# Linux 사용자 서비스 운영

저장소 루트에서 서비스 계정으로 실행한다. Node.js 22 이상, npm, systemd 사용자 세션이 필요하다. 서버는 종료되면 3초 뒤, SSH 터널은 연결이 끊어져 SSH가 종료되면 5초 뒤 재시작한다. 두 유닛의 표준 출력과 오류는 journald에 기록한다.

## 최초 설치와 기존 서버 전환

1. 기존 `nohup` 서버의 데이터 디렉터리와 포트, 터널 설정을 확인한다. 같은 SQLite 데이터와 SSH 호스트 키를 계속 사용하도록 아래 경로와 포트를 맞춘다. 릴레이 주소와 키 경로를 실제 값으로 바꾸고, 서비스 계정에서 릴레이 호스트 키를 확인한 뒤 대화형 입력 없이 SSH 접속이 가능한지 확인한다.
2. Bash에서 다음 예제로 유닛을 미리 확인한다. `--dry-run`도 파일을 쓰므로 별도 디렉터리를 지정한다. 릴레이의 루프백 5001을 서버의 루프백 2223으로 연결한다. 외부 접속이 필요하면 기존 릴레이의 공개 주소와 포워딩 설정을 확인하고 `--remote-bind-host`를 맞춘다. 터널이 필요 없으면 `--with-tunnel`부터 끝까지 생략한다.

```bash
npm ci
npm run build
options=(
  --data-dir "$PWD/.terminal-world-data" --ssh-port 2223 --bridge-port 4310
  --memory-max 512M --enable-linger
  --with-tunnel --oci-host relay.example.com --oci-user ubuntu
  --oci-key "$HOME/.ssh/id_ed25519" --remote-bind-host 127.0.0.1 --remote-port 5001
)
preview=$(mktemp -d)
scripts/ops/install-systemd-user.sh "${options[@]}" --dry-run --unit-dir "$preview"
cat "$preview"/*.service
```

3. 기존 터널과 서버의 프로세스를 확인하고 정상 종료한 다음 같은 셸에서 설치한다. `--enable-linger`는 로그아웃 후와 재부팅 시에도 사용자 서비스를 유지한다. 권한이 부족하면 관리자가 해당 계정에 `sudo loginctl enable-linger 계정명`을 실행한 뒤 이 옵션을 빼고 설치한다.

```bash
scripts/ops/install-systemd-user.sh "${options[@]}"
scripts/ops/status.sh --ssh-port 2223 --bridge-port 4310
systemctl --user show terminal-world-server.service -p MemoryMax -p MemoryCurrent -p NRestarts
journalctl --user -u terminal-world-server.service -u terminal-world-oci-tunnel.service -n 100 -f
```

상태에서 두 유닛이 active이고 linger가 yes인지 확인한다. 릴레이에서 `ssh -p 5001 127.0.0.1`로 접속해 TUI를 확인한다. 메모리 제한은 기본 512M이며 호스트의 cgroup 메모리 제어가 필요하다. 실제 사용량과 서버 여유에 맞춰 `--memory-max` 또는 `TW_MEMORY_MAX`로 조정한다.

## 업데이트와 중지

`scripts/ops/deploy.sh`는 현재 브랜치에서 `git pull --ff-only`와 `npm run build`가 성공하면 서버만 재시작하고 활성 상태를 확인한다. 의존성이 변경되면 먼저 해당 버전을 내려받아 `npm ci`로 갱신한다. 배포 후 위의 포트와 접속 확인을 반복한다.

유닛 옵션을 바꿀 때는 설치 명령을 다시 실행한 뒤 변경된 유닛을 명시적으로 재시작한다. 수동 실행으로 되돌리려면 먼저 터널과 서버를 중지하고 자동 시작을 해제한다. 터널을 설치하지 않았다면 해당 유닛은 생략한다.

```bash
systemctl --user disable --now terminal-world-oci-tunnel.service terminal-world-server.service
```
