# Terminal World

SSH로 입장하는 개발자 커뮤니티입니다. 하나의 서버에 여러 사용자가 접속해 개인 터미널을 탐방하고, 대화하고, 집중 시간을 기록하고, 팀원과 오픈소스 기회를 찾을 수 있어요.

## 실행

서버는 Node.js 22.13 이상을 사용합니다. 접속자는 UTF-8과 256색을 지원하는 OpenSSH 터미널을 사용하면 됩니다.

일부 Node.js 22 버전은 시작할 때 SQLite `ExperimentalWarning`을 표시합니다. 서버가 시작되면 SSH 접속 주소가 출력됩니다.

```bash
npm ci --include=dev && npm run build && node dist/cli.js serve
```

빌드에서 `tsc: command not found`가 나오면 프로젝트 폴더에서 `npm ci --include=dev`를 실행해 TypeScript까지 설치하세요.

다른 터미널에서 접속합니다.

```bash
ssh -p 2222 world@127.0.0.1
```

같은 네트워크의 다른 기기에서 접속하려면 서버 실행에 `--host 0.0.0.0`을 추가하고 클라이언트에 서버의 내부 주소를 지정합니다.

창 크기에 맞춰 화면이 다시 그려집니다. 66×24 미만에서는 목록을 표시하고, 48×16 미만에서는 창을 키우라는 안내가 나옵니다. 큰 지도는 120×30 이상을 권장합니다. 방향키와 Enter 또는 마우스 클릭으로 공간에 들어가고, `L`로 지도·목록을 전환합니다. `A`로 계정 메뉴를 열고, `M`으로 월드에 돌아옵니다. `H`는 도움 요청, `/`는 질문·해결 검색, `N`은 내 질문의 새 답변을 엽니다. 입력 화면에서는 Tab과 Ctrl+S를 사용합니다. 마우스 이벤트를 지원하는 터미널에서는 지도 카드, 목록 항목, 입력 필드와 하단 버튼을 클릭할 수 있습니다.

| 공간 | 할 수 있는 일 |
| --- | --- |
| Lobby | 공지, 현재 접속자, 회원 공간 탐색, 탈퇴 공간 방명록 보관함 |
| Cafe | 7개 게시판과 댓글, 모집 조건 검색·마감·관심 저장, 공개 GitHub 저장소와 이슈 |
| Focus Room | 집중 시작·종료, 내 기록, 한국 시간 기준 일별 랭킹 |
| RoofTop | 로그인 회원의 실시간 채팅 |
| Living Room | 자리 비움과 복귀 |
| Personal Spaces | 프로필, ASCII 아트 프리셋, 4가지 테마와 저장 전 미리보기, 방명록, 도움 요청과 채팅 |

계정 메뉴에서 회원가입·로그인·복구, 비밀번호 변경, 내 신고 내역, CLI·MCP 연동, 탈퇴를 관리할 수 있습니다. 가입·복구 직후 표시되는 복구 코드는 아이디와 함께 보관하세요.

지도와 목록에서 공간별 접속 수와 집중·채팅·게시판 활동을 볼 수 있습니다. 도움 요청은 계정 메뉴나 내 개인 공간에서 상황·실행 정보·에러 로그와 함께 올릴 수 있습니다. 다른 회원은 질문에 답변하거나 개인 공간의 도움 채팅에 참여할 수 있습니다. 질문자는 답변을 채택하고 원인과 해결 방법을 검색 가능한 사례로 남길 수 있습니다.

기존 로컬 데모는 `npm start`로 실행합니다. SSH 커뮤니티는 `--data`로 지정한 서버 데이터 디렉터리를 사용하며, 기본값은 `./terminal-world-data`입니다.

## CLI와 MCP

```bash
node dist/cli.js call help
node dist/cli.js call posts --input '{"board":"정보 공유"}' --json
node dist/cli.js auth --interface cli --scopes read,write
node dist/cli.js watch chat
node dist/cli.js watch focus --start
```

`call help <작업>`으로 입력을 확인할 수 있습니다. `--stdin`과 `--file`로 JSON을 전달할 수 있으며, 쓰기 결과가 미확인일 때 같은 `--request-id`로 재시도합니다. 가입·복구·비밀번호 입력은 대화형 터미널에서만 진행합니다. `auth`가 발급한 연동은 24시간 유효하며 계정 메뉴에서 회수할 수 있습니다.

MCP 호스트에는 아래와 같이 stdio 서버를 등록하세요. 게스트 공개 조회가 기본이며, 회원 조회는 먼저 직접 `node dist/cli.js auth --interface mcp`로 승인합니다. 쓰기에는 `--scopes write --action <작업> --target <정확한 대상>`으로 사용자 승인을 부여합니다. 프로필 작업과 채팅·집중 작업의 대상은 계정 ID, 게시글 작성은 게시판 이름, 모집 작성은 `프로젝트/공모전 모집`입니다. 관리자 신고·삭제 이력 조회는 `community`, 공지 작성은 `lobby`를 대상으로 지정합니다.

```json
{
  "mcpServers": {
    "terminal-world": {
      "command": "node",
      "args": ["/absolute/path/to/Terminal-World/dist/cli.js", "mcp"]
    }
  }
}
```

CLI·MCP API는 기본으로 `http://127.0.0.1:4317`에 바인딩됩니다. 원격 접근에는 HTTPS 프록시를 두거나 별도로 인증한 SSH 터널을 사용하고, 클라이언트의 `TERMINAL_WORLD_URL`을 지정합니다. GitHub 검색은 공개 API를 이용합니다. 이슈 설명은 출처가 표시된 데모 응답입니다. `serve --newer-days <일수>`로 신생 기간을 설정할 수 있고, `--trend-days <일수> --trend-min-stars <증가량>`을 함께 설정하면 공개 관측치의 스타 증가량을 사용합니다. 비교 관측치가 쌓이기 전에는 미분류로 표시합니다.

## 운영

```bash
docker compose up --build
node dist/cli.js admin <아이디> grant
node dist/cli.js admin <아이디> revoke
node dist/cli.js ops logs
node dist/cli.js ops privacy-list
node dist/cli.js ops restore --backup YYYY-MM-DD.sqlite
```

Compose는 SSH를 로컬 2222 포트에 연결하고 데이터 볼륨을 유지합니다. 컨테이너 안에서 운영 명령을 실행하려면 `docker compose exec terminal-world node dist/cli.js … --data /data`를 사용합니다.

SQLite 운영 데이터와 함께 별도 복구 기록을 보존합니다. 자동 백업은 한국 시간 기준 하루 한 번 만들어지고 7일 동안 보관됩니다. 복구는 서버를 종료한 뒤 같은 운영 폴더에서 실행하며, 이후 삭제·탈퇴·연동 회수·보존 기한을 반영합니다. 운영 폴더의 `restore-guard.sqlite`도 함께 보존하세요.

개인정보 삭제는 운영자가 별도 창구에서 접수한 뒤 `ops privacy-open --file <JSON>` (`target`, `verification`, `reason`)으로 기록하고, `ops privacy-resolve --file <JSON>` (`id`, `outcome`, `reason`, `confirm`)로 마감합니다. `outcome`은 `deleted` 또는 `dismissed`, `confirm`은 `확인`입니다.

## 개발 및 검증

```bash
npm run typecheck
npm run build
npm test
```

- `src/community/`에는 공유 서비스, SQLite 저장소, SSH TUI, CLI, MCP, GitHub 공개 조회가 있습니다.
- 현재 동작은 [구현 명세](docs/implementation-spec.md)에 정리되어 있습니다.
- 요구사항은 [분석 명세](docs/requirements-analysis.md), 시연 범위는 [데모 계획](docs/demo-plan.md)을 참고하세요.
