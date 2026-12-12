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

설치 명령을 다시 실행하면 지정한 유닛이 모두 재시작되어 연결이 끊길 수 있다. 기존 설정을 유지하려면 이전 옵션도 함께 전달한다. 수동 실행으로 되돌리려면 먼저 터널과 서버를 중지하고 자동 시작을 해제한다. 터널을 설치하지 않았다면 해당 유닛은 생략한다.

```bash
systemctl --user disable --now terminal-world-oci-tunnel.service terminal-world-server.service
```

## 원격 MCP 연결 (선택)

내장 SSH TUI는 포트 포워딩(`ssh -L`)을 지원하지 않는다. 원격 MCP 클라이언트는 HTTPS로 Streamable HTTP 엔드포인트에 연결한다. 기본값은 MCP HTTP 비활성이며 호스트나 포트만 바꿔도 켜지지 않는다.

서버와 프록시가 같은 호스트에서 실행되는 경우 다음처럼 루프백에 바인딩한다. 앞서 사용한 Bash 배열 `options`를 유지한다.

```bash
mcp=(--mcp-http --mcp-host 127.0.0.1 --mcp-port 4311)
scripts/ops/install-systemd-user.sh "${options[@]}" "${mcp[@]}"
scripts/ops/status.sh --ssh-port 2223 --bridge-port 4310 "${mcp[@]}"
```

두 스크립트에 같은 옵션을 전달하거나 `TW_MCP_HTTP=1`, `TW_MCP_HOST`(기본 `127.0.0.1`), `TW_MCP_PORT`(기본 `4311`)를 설정한다. 명령행 값이 우선한다. 직접 실행할 때는 `node dist/cli.js serve --mcp-http --mcp-host 127.0.0.1 --mcp-port 4311`을 사용한다. IPv6 주소는 대괄호 없이 입력한다.

### HTTPS 프록시

`mcp.example.com`을 프록시를 가리키는 실제 도메인으로 교체한다. 외부에는 HTTPS `/mcp`만 제공하고 Bridge와 MCP의 평문 포트는 공개하지 않는다. 프록시가 별도 릴레이에 있다면 사설망 또는 별도의 보안 터널로 MCP에 연결하고 프록시만 접근하도록 제한한다. 위의 OCI 터널은 SSH TUI만 전달한다.

다음 중 하나를 사용한다. GET, POST, DELETE 및 `Authorization`, `Mcp-Session-Id`, `MCP-Protocol-Version` 헤더를 그대로 전달하고 SSE 응답 버퍼링을 끈다.

[Caddy 설정](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy) 예시

```caddyfile
mcp.example.com {
    handle /mcp {
        reverse_proxy 127.0.0.1:4311 {
            flush_interval -1
        }
    }
    handle {
        respond 404
    }
}
```

[Nginx 설정](https://nginx.org/en/docs/http/ngx_http_proxy_module.html) 예시 (인증서와 키 경로를 실제 값으로 바꾼다)

```nginx
server {
    listen 443 ssl;
    server_name mcp.example.com;
    ssl_certificate /etc/letsencrypt/live/mcp.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/mcp.example.com/privkey.pem;

    location = /mcp {
        proxy_pass http://127.0.0.1:4311;
        proxy_http_version 1.1;
        proxy_set_header Connection "";
        proxy_buffering off;
        proxy_cache off;
        proxy_read_timeout 1h;
    }
    location / { return 404; }
}
```

설정을 검증하고 프록시를 다시 로드한 뒤 외부에서 `curl -i https://mcp.example.com/mcp`로 확인한다. 세션 없는 GET의 정상 응답은 HTTP 400과 JSON-RPC 오류 코드 `-32000`, `Mcp-Session-Id` 필수 메시지다. `status.sh --mcp-http`는 이 응답을 로컬에서 확인하며 실패하면 `UNHEALTHY`를 출력하고 종료 코드 1을 반환한다. 마지막으로 클라이언트에 `https://mcp.example.com/mcp`를 등록하고 도구 목록을 조회한다.
