# CollectRelink

After Effects용 ExtendScript 도구입니다. 프로젝트 폴더 밖(예: 다운로드 폴더)에 있는
푸티지를 프로젝트 폴더 하위 `/footage`로 복사한 뒤, 컴프의 링크를 복사본으로
교체합니다. 원본 파일은 건드리지 않습니다 (move가 아니라 copy).

## 설치

1. [`CollectRelink.jsx`](./CollectRelink.jsx) 파일을 After Effects의
   `Scripts/ScriptUI Panels/` 폴더에 넣습니다.
2. After Effects를 재시작합니다.
3. `Window` 메뉴 하단에서 "CollectRelink" 패널을 찾을 수 있습니다.

## 필수 설정

After Effects 환경설정 > 스크립팅 및 표현식 에서
**"스크립트가 파일에 쓰고 네트워크에 액세스하도록 허용"** 을 체크해야 합니다.
(파일 복사 기능에 필요합니다.)

## 사용법

1. 프로젝트를 먼저 저장합니다 (프로젝트 폴더 위치가 필요합니다).
2. CollectRelink 패널에서 **Collect & Relink** 버튼을 클릭합니다.
3. 프로젝트 폴더 밖에 있는 푸티지가 `/footage` 폴더로 복사되고, 컴프의 링크가
   복사본으로 자동 교체됩니다.
4. 이미 `/footage` 폴더 안에 있거나, 누락되었거나, 솔리드/플레이스홀더인
   항목은 건너뜁니다.

작업 결과는 패널 하단에 "복사 N · 재링크 N · 건너뜀 N" 형태로 표시됩니다.
