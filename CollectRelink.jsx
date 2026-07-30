// Collect & Relink v1 — After Effects (ExtendScript)
// -------------------------------------------------------------
// 프로젝트 폴더 밖(예: 다운로드)에 있는 푸티지를
// 프로젝트 폴더 하위 /footage 로 복사한 뒤, 컴프의 링크를 복사본으로 교체.
// 원본은 건드리지 않음 (move가 아니라 copy) — 단, "재링크된 원본을 휴지통으로
// 이동" 체크박스를 켜면 성공적으로 수집된 원본만 OS 휴지통으로 이동함 (기본 꺼짐).
//
// "새 푸티지 자동 감지" 체크박스를 켜면 app.scheduleTask로 프로젝트를
// 주기적으로 스캔해서, 아직 수집되지 않은 새 푸티지가 추가되는 즉시
// 버튼을 누르지 않아도 자동으로 Collect & Relink를 실행함.
//
// 중복 판별은 파일 크기 + 앞/뒤 일부 샘플링한 지문(fingerprint)으로 함.
// PNG 시퀀스는 대표 프레임 하나가 아니라 같은 폴더의 프레임 전체를 찾아
// footage/sequences/<시퀀스이름>/ 으로 모아 복사하고 시퀀스 전체를 재연결함.
//
// 설치: 이 파일을 AE의 "Scripts/ScriptUI Panels/" 폴더에 넣고 AE 재시작.
//       Window 메뉴 하단에 "CollectRelink" 로 뜸.
// 필수: 환경설정 > 스크립팅 및 표현식 >
//       "스크립트가 파일에 쓰고 네트워크에 액세스하도록 허용" 체크
//       (파일 복사 및 휴지통 이동에 필요).
// -------------------------------------------------------------

(function (thisObj) {

    var ASSETS_SUBFOLDER   = "footage";
    var SEQUENCE_SUBFOLDER = "sequences";   // footage/sequences/<시퀀스이름>/ 에 프레임을 모음
    var POLL_INTERVAL_MS   = 3000;          // 자동 감지 주기 (ms)
    var HASH_SAMPLE_BYTES  = 65536;         // 지문 계산 시 앞/뒤로 샘플링할 바이트 수 (64KB)

    var watchTaskId = null;   // app.scheduleTask가 반환한 task id (감시 중이 아니면 null)
    var knownItemIds = {};    // 마지막으로 확인한 시점의 프로젝트 아이템 id 집합
    var log;                  // build()에서 할당되는 상태 표시 텍스트 (자동 감지에서도 재사용)
    var moveOriginalsToTrash = false; // 체크박스로 토글, 기본 false — 원본 보존이 기본

    function uniqueTarget(folder, name) {
        var dot  = name.lastIndexOf(".");
        var base = (dot > 0) ? name.substring(0, dot) : name;
        var ext  = (dot > 0) ? name.substring(dot)   : "";
        var n = 1, t;
        do {
            t = new File(folder.fsName + "/" + base + "_" + n + ext);
            n++;
        } while (t.exists);
        return t;
    }

    function insideFolder(file, folder) {
        var a = decodeURI(file.parent.fsName).replace(/\\/g, "/").toLowerCase();
        var b = decodeURI(folder.fsName).replace(/\\/g, "/").toLowerCase();
        return a.indexOf(b) === 0;
    }

    function escapeRegExp(s) {
        return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }

    function fnv1a(str) {
        var hash = 0x811c9dc5;
        for (var i = 0; i < str.length; i++) {
            hash ^= str.charCodeAt(i) & 0xff;
            hash = (hash * 0x01000193) >>> 0;
        }
        return hash.toString(16);
    }

    // 대용량 푸티지 전체를 읽으면 AE가 오래 멈추므로, 작은 파일은 전체를,
    // 큰 파일은 앞/뒤 일부만 샘플링해서 지문을 만듦. 완벽한 암호학적 해시는
    // 아니지만 파일 크기만 비교하는 것보다 훨씬 정확함.
    function fingerprint(file) {
        if (!file.exists) return null;
        var size = file.length;
        var savedEncoding = file.encoding;
        file.encoding = "BINARY";
        if (!file.open("r")) { file.encoding = savedEncoding; return null; }

        var data;
        if (size <= HASH_SAMPLE_BYTES * 2) {
            data = file.read(size);
        } else {
            var head = file.read(HASH_SAMPLE_BYTES);
            file.seek(-HASH_SAMPLE_BYTES, 2);
            var tail = file.read(HASH_SAMPLE_BYTES);
            data = head + tail;
        }
        file.close();
        file.encoding = savedEncoding;

        return size + ":" + fnv1a(data);
    }

    function sameFile(a, b) {
        if (a.length !== b.length) return false;
        var fa = fingerprint(a), fb = fingerprint(b);
        return fa !== null && fa === fb;
    }

    // 원본을 영구 삭제(file.remove())하지 않고 OS 휴지통/Trash로 이동.
    function moveToTrash(file) {
        if (!file.exists) return;
        var path = file.fsName;
        if ($.os.indexOf("Windows") !== -1) {
            var psPath = path.replace(/'/g, "''");
            system.callSystem(
                'powershell -NoProfile -NonInteractive -Command "Add-Type -AssemblyName Microsoft.VisualBasic; ' +
                "[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile('" + psPath + "', " +
                "'OnlyErrorDialogs','SendToRecycleBin')\""
            );
        } else {
            var posixPath = path.replace(/"/g, '\\"');
            system.callSystem('osascript -e \'tell application "Finder" to delete POSIX file "' + posixPath + '"\'');
        }
    }

    // 시퀀스 프레임 파일명에서 숫자 부분을 \d+ 로 치환한 형제 프레임 매칭용 정규식
    function sequenceSiblingRegex(name) {
        var m = name.match(/^(.*?)(\d+)(\.[^.]*)$/);
        if (!m) return null;
        return new RegExp("^" + escapeRegExp(m[1]) + "\\d+" + escapeRegExp(m[3]) + "$", "i");
    }

    function sequenceBaseName(name) {
        var m = name.match(/^(.*?)(\d+)(\.[^.]*)$/);
        var base = m ? m[1] : name.replace(/\.[^.]*$/, "");
        base = base.replace(/[_\-. ]+$/, "");
        return base || "sequence";
    }

    function collectSequenceFiles(folder, sampleFile) {
        var re = sequenceSiblingRegex(sampleFile.name);
        if (!re) return [sampleFile];
        var matches = folder.getFiles(function (file) {
            return (file instanceof File) && re.test(file.name);
        });
        matches.sort(function (a, b) {
            if (a.name < b.name) return -1;
            if (a.name > b.name) return 1;
            return 0;
        });
        return matches.length ? matches : [sampleFile];
    }

    // 시퀀스 프레임 전체를 footage/sequences/<시퀀스이름>/ 으로 복사하고
    // replaceWithSequence로 시퀀스 전체를 재연결. 반환값: "copied" | "skipped"
    function collectSequence(item, f, sequencesRoot) {
        if (!sequencesRoot.exists) sequencesRoot.create();

        var baseName = sequenceBaseName(f.name);
        var seqFolder = new Folder(sequencesRoot.fsName + "/" + baseName);

        if (seqFolder.exists && seqFolder.getFiles().length > 0) {
            return "skipped"; // 이미 이전에 수집된 시퀀스로 판단
        }
        if (!seqFolder.exists) seqFolder.create();

        var frames = collectSequenceFiles(f.parent, f);
        var firstFrameTarget = null;

        for (var j = 0; j < frames.length; j++) {
            var src = frames[j];
            var dst = new File(seqFolder.fsName + "/" + src.name);
            if (!src.copy(dst)) return "skipped";
            if (src.fsName === f.fsName) firstFrameTarget = dst;
        }
        if (!firstFrameTarget) firstFrameTarget = new File(seqFolder.fsName + "/" + f.name);

        item.replaceWithSequence(firstFrameTarget, false, item.mainSource.nativeFrameRate);
        return "copied";
    }

    function trashSequenceSources(f) {
        var frames = collectSequenceFiles(f.parent, f);
        for (var i = 0; i < frames.length; i++) moveToTrash(frames[i]);
        return frames.length;
    }

    function run(log) {
        var proj = app.project;
        if (!proj || !proj.file) {
            alert("먼저 프로젝트를 저장해줘 — 프로젝트 폴더 위치를 알아야 해.");
            return;
        }

        var assets = new Folder(proj.file.parent.fsName + "/" + ASSETS_SUBFOLDER);
        if (!assets.exists) assets.create();

        var sequencesRoot = new Folder(assets.fsName + "/" + SEQUENCE_SUBFOLDER);

        var copied = 0, relinked = 0, skipped = 0, trashed = 0;

        app.beginUndoGroup("Collect & Relink");
        try {
            for (var i = 1; i <= proj.numItems; i++) {
                var item = proj.item(i);
                if (!(item instanceof FootageItem)) continue;
                if (!(item.mainSource instanceof FileSource)) continue; // 솔리드/플레이스홀더 제외
                if (item.footageMissing) { skipped++; continue; }

                var f = item.file;
                if (!f || !f.exists) { skipped++; continue; }
                if (insideFolder(f, assets)) { skipped++; continue; } // 이미 취합됨

                if (item.mainSource.isSequence) {
                    var result = collectSequence(item, f, sequencesRoot);
                    if (result === "copied") {
                        copied++; relinked++;
                        if (moveOriginalsToTrash) trashed += trashSequenceSources(f);
                    } else {
                        skipped++;
                    }
                    continue;
                }

                var target = new File(assets.fsName + "/" + f.name);
                var isNewCopy = true;

                if (target.exists) {
                    if (sameFile(target, f)) {
                        item.replace(target); // 지문이 같은 파일이 이미 있음 → 링크만 교체
                        relinked++;
                        isNewCopy = false;
                    } else {
                        target = uniqueTarget(assets, f.name); // 이름 충돌 → 새 이름
                    }
                }

                if (isNewCopy) {
                    if (f.copy(target)) {
                        item.replace(target);
                        copied++; relinked++;
                    } else {
                        skipped++;
                        continue;
                    }
                }

                if (moveOriginalsToTrash) {
                    moveToTrash(f);
                    trashed++;
                }
            }
        } catch (e) {
            alert("에러: " + e.toString());
        } finally {
            app.endUndoGroup();
        }

        var msg = "복사 " + copied + " · 재링크 " + relinked + " · 건너뜀 " + skipped +
            (moveOriginalsToTrash ? " · 휴지통 " + trashed : "");
        if (log) log.text = msg; else alert(msg);
    }

    function snapshotItemIds() {
        var ids = {};
        var proj = app.project;
        if (!proj) return ids;
        for (var i = 1; i <= proj.numItems; i++) {
            ids[proj.item(i).id] = true;
        }
        return ids;
    }

    // prevIds에 없던, 아직 수집되지 않은 파일 기반 푸티지가 새로 생겼는지 확인
    function hasNewFootage(prevIds) {
        var proj = app.project;
        if (!proj) return false;
        for (var i = 1; i <= proj.numItems; i++) {
            var item = proj.item(i);
            if (prevIds[item.id]) continue;
            if (!(item instanceof FootageItem)) continue;
            if (!(item.mainSource instanceof FileSource)) continue;
            if (item.footageMissing) continue;
            if (!item.file || !item.file.exists) continue;
            return true;
        }
        return false;
    }

    function pollOnce() {
        try {
            if (app.project && hasNewFootage(knownItemIds)) run(log);
            knownItemIds = snapshotItemIds();
        } catch (e) {
            // 감시 도중 에러(패널 닫힘, 프로젝트 없음 등)는 무시하고 다음 주기에 계속 시도
        }
    }

    function startWatch() {
        if (watchTaskId !== null) return;
        knownItemIds = snapshotItemIds();
        $.global.__collectRelinkPoll = pollOnce; // scheduleTask는 문자열로 실행되므로 전역에 노출
        watchTaskId = app.scheduleTask("$.global.__collectRelinkPoll()", POLL_INTERVAL_MS, true);
    }

    function stopWatch() {
        if (watchTaskId === null) return;
        app.cancelTask(watchTaskId);
        watchTaskId = null;
    }

    function build(thisObj) {
        var win = (thisObj instanceof Panel)
            ? thisObj
            : new Window("palette", "CollectRelink", undefined, {resizeable: true});

        win.orientation  = "column";
        win.alignChildren = ["fill", "top"];
        win.spacing = 8;
        win.margins = 12;

        var btn = win.add("button", undefined, "Collect & Relink");

        var watchCheckbox = win.add("checkbox", undefined,
            "새 푸티지 자동 감지 (" + (POLL_INTERVAL_MS / 1000) + "초 주기)");

        var trashCheckbox = win.add("checkbox", undefined,
            "재링크된 원본을 휴지통으로 이동 (기본 꺼짐)");

        log = win.add("statictext", undefined, "Ready.", {multiline: true});
        log.preferredSize = [220, 40];

        btn.onClick = function () { run(log); };

        watchCheckbox.onClick = function () {
            if (watchCheckbox.value) {
                startWatch();
                log.text = "자동 감지 시작됨. 새 푸티지가 추가되면 자동으로 수집합니다.";
            } else {
                stopWatch();
                log.text = "자동 감지 중지됨.";
            }
        };

        trashCheckbox.onClick = function () {
            moveOriginalsToTrash = trashCheckbox.value;
        };

        win.onClose = function () { stopWatch(); };

        win.layout.layout(true);
        return win;
    }

    var ui = build(thisObj);
    if (ui instanceof Window) { ui.center(); ui.show(); }

})(this);
