// Collect & Relink v1 — After Effects (ExtendScript)
// -------------------------------------------------------------
// 프로젝트 폴더 밖(예: 다운로드)에 있는 푸티지를
// 프로젝트 폴더 하위 /footage 로 복사한 뒤, 컴프의 링크를 복사본으로 교체.
// 원본은 건드리지 않음 (move가 아니라 copy).
//
// 설치: 이 파일을 AE의 "Scripts/ScriptUI Panels/" 폴더에 넣고 AE 재시작.
//       Window 메뉴 하단에 "CollectRelink" 로 뜸.
// 필수: 환경설정 > 스크립팅 및 표현식 >
//       "스크립트가 파일에 쓰고 네트워크에 액세스하도록 허용" 체크 (파일 복사에 필요).
// -------------------------------------------------------------

(function (thisObj) {

    var ASSETS_SUBFOLDER = "footage"; // 원하면 "assets" 등으로 변경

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

    function run(log) {
        var proj = app.project;
        if (!proj || !proj.file) {
            alert("먼저 프로젝트를 저장해줘 — 프로젝트 폴더 위치를 알아야 해.");
            return;
        }

        var assets = new Folder(proj.file.parent.fsName + "/" + ASSETS_SUBFOLDER);
        if (!assets.exists) assets.create();

        var copied = 0, relinked = 0, skipped = 0;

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

                var target = new File(assets.fsName + "/" + f.name);

                if (target.exists) {
                    if (target.length === f.length) {
                        item.replace(target); // 같은 파일이 이미 있음 → 링크만 교체
                        relinked++;
                        continue;
                    }
                    target = uniqueTarget(assets, f.name); // 이름 충돌 → 새 이름
                }

                if (f.copy(target)) {
                    item.replace(target);
                    copied++; relinked++;
                } else {
                    skipped++;
                }
            }
        } catch (e) {
            alert("에러: " + e.toString());
        } finally {
            app.endUndoGroup();
        }

        var msg = "복사 " + copied + " · 재링크 " + relinked + " · 건너뜀 " + skipped;
        if (log) log.text = msg; else alert(msg);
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
        var log = win.add("statictext", undefined, "Ready.", {multiline: true});
        log.preferredSize = [220, 40];

        btn.onClick = function () { run(log); };

        win.layout.layout(true);
        return win;
    }

    var ui = build(thisObj);
    if (ui instanceof Window) { ui.center(); ui.show(); }

})(this);
