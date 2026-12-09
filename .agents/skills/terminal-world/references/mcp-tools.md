# Terminal-World MCP Tools Reference (58 Tools)

All tools return JSON inside `content[0].text` as `{ "ok": true, "data": ..., "meta": ... }` or `{ "ok": false, "error": { "code", "field", "message" } }` with `isError: true`.

## 1. Auth & Integration (9)

| Tool | Scope | Key Arguments | Notes |
|---|---|---|---|
| `auth_status` | guest | none | Check active member, grant, scopes, expiry |
| `auth_start_approval` | guest | `scopes?`, `requestedTtlSec?`, `clientLabel?` | Issues 6-char approval code (5m TTL) |
| `auth_complete_approval` | guest | `code` (6 chars) | Exchanges approved code and stores tokens (`0600`) |
| `auth_list_grants` | auth | none | Lists member's integration grants |
| `auth_revoke_grant` | auth | `grantId`, `reason?`, `confirm: true` | Revokes grant immediately |
| `auth_signup` | handoff | none | Always returns `HANDOFF_REQUIRED` -> CLI/SSH |
| `auth_recover` | handoff | none | Always returns `HANDOFF_REQUIRED` -> CLI/SSH |
| `auth_change_password` | handoff | none | Always returns `HANDOFF_REQUIRED` -> CLI/SSH |
| `auth_withdraw` | handoff | none | Always returns `HANDOFF_REQUIRED` -> CLI/SSH |

## 2. World & Profile (5)

| Tool | Scope | Key Arguments | Notes |
|---|---|---|---|
| `world_list_spaces` | guest | none | Public spaces + public personal spaces |
| `lobby_get_overview` | guest | none | Online/AFK members, guest count, active notices |
| `profile_get` | guest | `identifier` (nickname or id) | Personal space profile |
| `profile_preview_update` | write | `introduction?`, `technologyStack?`, `currentStatus?`, `projectUrl?`, `asciiArt?`, `colorTheme?` | Dry-run preview without saving |
| `profile_update` | write | same as preview + `idempotencyKey?` | Saves own profile (`dark\|light\|green\|amber`) |

## 3. Guestbook (5)

| Tool | Scope | Key Arguments | Notes |
|---|---|---|---|
| `guestbook_list` | guest | `targetSpace` | Lists entries for a personal space |
| `guestbook_list_archived` | guest | none | Archived guestbooks of withdrawn users |
| `guestbook_create` | write | `targetSpace`, `body`, `idempotencyKey?` | Leaves a guestbook entry |
| `guestbook_update` | write | `entryId`, `body`, `idempotencyKey?` | Edits own entry |
| `guestbook_delete` | write/admin | `entryId`, `reason?`, `confirm: true`, `idempotencyKey?` | Deletes entry |

## 4. Boards, Posts & Comments (9)

Fixed Cafe `boardId` values: `free`, `dev-qna`, `info`, `mcp`, `skills`, `opensource`, `recruitment`.

| Tool | Scope | Key Arguments | Notes |
|---|---|---|---|
| `board_list` | guest | none | Lists the 7 fixed Cafe boards |
| `post_list` | guest | `boardId`, `cursor?`, `limit?` | Cursor-paginated posts |
| `post_get` | guest | `postId` | Post detail + all comments (`untrustedContent: true`) |
| `post_create` | write | `boardId`, `title`, `body`, `idempotencyKey?` | Creates a new post |
| `post_update` | write | `postId`, `title?`, `body?`, `idempotencyKey?` | Edits own post |
| `post_delete` | write/admin | `postId`, `reason?`, `confirm: true`, `idempotencyKey?` | Deletes post and comments |
| `comment_create` | write | `postId`, `body`, `idempotencyKey?` | Adds a comment to a post |
| `comment_update` | write | `commentId`, `body`, `idempotencyKey?` | Edits own comment |
| `comment_delete` | write/admin | `commentId`, `reason?`, `confirm: true`, `idempotencyKey?` | Deletes comment |

## 5. Recruitment & Bookmarks (6)

| Tool | Scope | Key Arguments | Notes |
|---|---|---|---|
| `recruitment_search` | guest/optional | `type?`, `role?`, `skill?`, `mode?`, `state?`, `cursor?`, `limit?` | Filters recruitment posts |
| `recruitment_create` | write | `title`, `body`, `recruitmentType`, `progressNote`, `roles`, `participationPeriod`, `weeklyTime`, `participationMode`, `contactMethod`, `deadlineAt`, `ackPublic: true` | Requires public-contact acknowledgement |
| `recruitment_update` | write | `postId`, partial fields, `idempotencyKey?` | Updates own recruitment |
| `recruitment_close` | write | `postId`, `idempotencyKey?` | Closes recruitment early |
| `recruitment_bookmark_set` | write | `postId`, `saved`, `idempotencyKey?` | Saves/unsaves private bookmark |
| `recruitment_bookmark_list` | read | none | Lists own private bookmarks |

## 6. Chat, Live Session & Focus (10)

| Tool | Scope | Key Arguments | Notes |
|---|---|---|---|
| `chat_history` | guest | `limit?` | Recent RoofTop chat messages (14-day retention) |
| `chat_send` | write | `body`, `idempotencyKey?` | Sends RoofTop chat message |
| `session_open_live` | write | `spaceId?` | Opens explicit presence session (`space:lobby`, `space:focus`, `space:living`, etc.) |
| `session_move_space` | write | `sessionId`, `spaceId` | Moves session (e.g. `space:living` sets AFK) |
| `session_close_live` | write | `sessionId`, `reason?` | Closes presence session (closes active focus if owned) |
| `focus_status` | read | none | Active focus interval & today's accumulated time |
| `focus_start` | write | `sessionId`, `idempotencyKey?` | Starts focus timer owned by live session |
| `focus_stop` | write | `idempotencyKey?` | Stops active focus timer |
| `focus_history` | read | `limit?` | Own focus interval history |
| `focus_ranking` | guest | `date?` (`YYYY-MM-DD`) | Public daily focus ranking (`Asia/Seoul`) |

## 7. Moderation & Admin (7)

| Tool | Scope | Key Arguments | Notes |
|---|---|---|---|
| `report_create` | write | `targetKind`, `targetId`, `reason`, `idempotencyKey?` | Reports post/comment/guestbook/chat |
| `report_list_mine` | read | none | Views own submitted reports and outcomes |
| `admin_notice_manage` | admin | `action` (`create\|update\|end`), `noticeId?`, `title?`, `body?` | Manages Lobby notices |
| `admin_report_list` | admin | `state?` (`received\|reviewed`) | Lists reports for review |
| `admin_report_review` | admin | `reportId`, `outcome` (`deleted\|no_action`), `resolutionReason`, `confirm: true` | Reviews report |
| `admin_delete_content` | admin | `targetKind`, `targetId`, `reason`, `confirm: true` | Direct moderation delete |
| `admin_deletion_history` | admin | none | Lists 90-day deletion audit log |

## 8. Open Source Discovery & Demo AI (7)

All OSS tools wrap external GitHub content with `untrustedContent: true`.

| Tool | Scope | Key Arguments | Notes |
|---|---|---|---|
| `oss_list_popular_repos` | guest | `language?`, `topic?`, `q?`, `cursor?`, `limit?` | Popular public repos by stars |
| `oss_search_issues` | guest | `language?`, `topic?`, `q?`, `cursor?`, `limit?` | Small/new (365d) & 7d trending contribution issues |
| `oss_get_issue` | guest | `issueId` (`owner/repo#num`) | Issue detail + live status/checkedAt |
| `oss_explain_issue_demo` | guest | `issueId` | Explicit demo AI explanation (`mode: "demo"`) |
| `oss_get_repo_readme` | guest | `repoFullName` (`owner/repo`) | Cached/live repository `README.md` |
| `oss_search_prs` | guest | `repoFullName?`, `language?`, `topic?`, `q?`, `state?`, `limit?` | Public Pull Request search |
| `oss_get_pr` | guest | `prId` (`owner/repo#num`) | PR detail (branch refs, diff stats, markdown body) |
