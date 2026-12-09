function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function sanitizeTerminalText(raw: string): string {
  return raw
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b[P^_][\s\S]*?\x1b\\/g, '')
    .replace(/\x1b[@-Z\\-_]/g, '')
    .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '');
}

function str(value: unknown, fallback = ''): string {
  if (value === null || value === undefined) return fallback;
  return sanitizeTerminalText(String(value));
}

function truncate(text: string, maxLen: number): string {
  const single = text.replace(/\s+/g, ' ').trim();
  if (single.length <= maxLen) return single;
  return `${single.slice(0, maxLen - 1)}…`;
}

function formatDataOriginLabel(origin: unknown): string {
  if (origin === 'live_github') return 'GitHub 공개 조회 (live_github)';
  if (origin === 'seed_snapshot') return '확인된 공개 자료 스냅샷 (seed_snapshot)';
  return str(origin);
}

function formatOssFreshnessHeader(
  data: Record<string, unknown>,
  nested?: Record<string, unknown>,
): string[] {
  const lines: string[] = [];
  const dataOrigin = data.dataOrigin ?? nested?.dataOrigin;
  const checkedAt = data.checkedAt ?? nested?.checkedAt;
  const stale = data.stale === true || nested?.stale === true;
  const latestUnconfirmed = data.latestUnconfirmed === true || dataOrigin === 'seed_snapshot';
  const fallbackErrorCode = data.fallbackErrorCode;
  const statusNotice = typeof data.statusNotice === 'string' && data.statusNotice.trim() ? data.statusNotice.trim() : null;
  const scopeNote = typeof data.scopeNote === 'string' && data.scopeNote.trim()
    ? data.scopeNote.trim()
    : (typeof data.selectionPolicyNote === 'string' && data.selectionPolicyNote.trim() ? data.selectionPolicyNote.trim() : null);

  const metaParts: string[] = [];
  if (dataOrigin) metaParts.push(`출처: ${formatDataOriginLabel(dataOrigin)}`);
  if (checkedAt) metaParts.push(`확인 시점: ${str(checkedAt)}`);
  if (metaParts.length > 0) {
    lines.push(`[${metaParts.join(' · ')}]`);
  }
  if (scopeNote) {
    lines.push(`범위: ${scopeNote}`);
  }
  if (stale || latestUnconfirmed) {
    const reasonParts: string[] = [];
    if (stale) reasonParts.push('캐시/이전 자료');
    if (fallbackErrorCode) reasonParts.push(`fallback=${str(fallbackErrorCode)}`);
    const suffix = reasonParts.length > 0 ? ` (${reasonParts.join(', ')})` : '';
    lines.push(`⚠ 현재 상태 미확인${suffix}`);
  }
  if (statusNotice) {
    lines.push(`안내: ${statusNotice}`);
  }
  return lines;
}

export function formatHumanOutput(resource: string, action: string, data: unknown): string {
  if (data === null || data === undefined) {
    return `[${resource} ${action}] 완료\n`;
  }

  if (!isRecord(data)) {
    return `${JSON.stringify(data, null, 2)}\n`;
  }

  // --- AUTH ---
  if (resource === 'auth') {
    if (action === 'signup' && isRecord(data.member)) {
      const m = data.member;
      const lines = [
        `회원가입 완료: @${str(m.nickname)} (${str(m.loginId)}, id=${str(m.id)})`,
      ];
      if (typeof data.recoveryCode === 'string') {
        lines.push(`복구 코드(1회 표시, 안전하게 보관하세요): ${data.recoveryCode}`);
      }
      return `${lines.join('\n')}\n`;
    }
    if (action === 'login' && isRecord(data.member)) {
      const m = data.member;
      const scopes = Array.isArray(data.effectiveScopes) ? data.effectiveScopes.join(', ') : '';
      return [
        `로그인 완료: @${str(m.nickname)} (${str(m.loginId)}, role=${str(m.role)})`,
        `권한 범위: ${scopes || '(없음)'}`,
        `자격 저장: ${str(data.credentialsPath)}`,
      ].join('\n') + '\n';
    }
    if (action === 'logout') {
      return `로그아웃 완료 (로컬 자격 삭제: ${data.removed ? '예' : '아니오'})\n`;
    }
    if (action === 'approve') {
      return `연동 승인 완료 (grantId=${str(data.grantId ?? (isRecord(data.grant) ? data.grant.id : ''))})\n`;
    }
    if (action === 'grants list' && Array.isArray(data.items)) {
      if (data.items.length === 0) return '연동 승인 내역이 없습니다.\n';
      const lines = data.items.map(item => {
        if (!isRecord(item)) return String(item);
        const scopes = Array.isArray(item.scopes) ? item.scopes.join(',') : '';
        const status = item.revokedAt ? `회수됨(${str(item.revokedAt)})` : `만료=${str(item.expiresAt)}`;
        const current = data.currentGrantId && item.id === data.currentGrantId ? ' *현재*' : '';
        return `- ${str(item.id)} [${str(item.channel)}] ${str(item.clientLabel)} (${scopes}) · ${status}${current}`;
      });
      return `${lines.join('\n')}\n`;
    }
  }

  // --- WORLD ---
  if (resource === 'world') {
    if (action === 'spaces' && Array.isArray(data.publicSpaces)) {
      const lines = ['[공용 공간]'];
      for (const space of data.publicSpaces) {
        if (isRecord(space)) {
          lines.push(`- ${str(space.id)}: ${str(space.name)} — ${truncate(str(space.summary ?? space.description), 80)}`);
        }
      }
      const personal = Array.isArray(data.personalSpaces) ? data.personalSpaces : [];
      lines.push(`[공개 개인 공간: ${personal.length}개]`);
      for (const ps of personal.slice(0, 20)) {
        if (isRecord(ps)) {
          lines.push(`- @${str(ps.nickname)} [${str(ps.colorTheme)}] ${truncate(str(ps.currentStatus || ps.introduction), 60)}`);
        }
      }
      return `${lines.join('\n')}\n`;
    }
    if (action === 'lobby') {
      const notices = Array.isArray(data.notices) ? data.notices : [];
      const presence = isRecord(data.presence) ? data.presence : null;
      const onlineMembers = presence && Array.isArray(presence.onlineMembers) ? presence.onlineMembers : [];
      const awayMembers = presence && Array.isArray(presence.awayMembers) ? presence.awayMembers : [];
      const onlineCount = presence && typeof presence.onlineCount === 'number'
        ? presence.onlineCount
        : onlineMembers.length;
      const awayCount = presence && typeof presence.awayCount === 'number'
        ? presence.awayCount
        : awayMembers.length;
      const guests = presence ? str(presence.guestCount, '0') : '0';
      const lines = [
        `Lobby 현황: 온라인 회원 ${onlineCount}명 · 자리비움 ${awayCount}명 · 게스트 ${guests}명 · 게시 중 공지 ${notices.length}건`,
      ];
      if (onlineMembers.length > 0) {
        const names = onlineMembers
          .filter(isRecord)
          .map(m => `@${str(m.nickname)}`)
          .join(', ');
        if (names) lines.push(`온라인: ${names}`);
      }
      if (awayMembers.length > 0) {
        const names = awayMembers
          .filter(isRecord)
          .map(m => `@${str(m.nickname)}`)
          .join(', ');
        if (names) lines.push(`자리비움: ${names}`);
      }
      for (const n of notices.slice(0, 10)) {
        if (isRecord(n)) {
          lines.push(`- [${str(n.id)}] ${str(n.title)}`);
        }
      }
      return `${lines.join('\n')}\n`;
    }
  }

  // --- BOARD ---
  if (resource === 'board') {
    if (action === 'list' && Array.isArray(data.items)) {
      const lines = data.items.map(item => {
        if (!isRecord(item)) return String(item);
        return `- ${str(item.id).padEnd(12)} ${str(item.name)} — ${str(item.description)}`;
      });
      return `${lines.join('\n')}\n`;
    }
    if (action === 'posts' && Array.isArray(data.items)) {
      if (data.items.length === 0) return '게시글이 없습니다.\n';
      const lines = data.items.map(item => {
        if (!isRecord(item)) return String(item);
        return `- [${str(item.id)}] ${str(item.title)} · @${str(item.authorNickname)} · 댓글 ${str(item.commentCount, '0')} · ${str(item.createdAt)}`;
      });
      return `${lines.join('\n')}\n`;
    }
    if (action === 'post get') {
      const lines = [
        `[${str(data.boardId)}] ${str(data.title)}`,
        `작성자: @${str(data.authorNickname)} · ID: ${str(data.id)} · 작성: ${str(data.createdAt)}`,
        '---',
        str(data.body),
      ];
      const comments = Array.isArray(data.comments) ? data.comments : [];
      lines.push('---', `댓글 (${comments.length})`);
      for (const c of comments) {
        if (isRecord(c)) {
          lines.push(`  [${str(c.id)}] @${str(c.authorNickname)} (${str(c.createdAt)}): ${str(c.body)}`);
        }
      }
      return `${lines.join('\n')}\n`;
    }
    if (action === 'post create' || action === 'post update') {
      const verb = action === 'post create' ? '작성' : '수정';
      return `게시글 ${verb} 완료: [${str(data.id)}] (${str(data.boardId)}) ${str(data.title)}\n`;
    }
    if (action === 'post delete') {
      return `게시글 삭제 완료: ${str(data.deletedPostId ?? data.id)}\n`;
    }
    if (action === 'comment create' || action === 'comment update') {
      const verb = action === 'comment create' ? '작성' : '수정';
      return `댓글 ${verb} 완료: [${str(data.id)}] (post=${str(data.postId)}) ${truncate(str(data.body), 80)}\n`;
    }
    if (action === 'comment delete') {
      return `댓글 삭제 완료: ${str(data.deletedCommentId ?? data.id)}\n`;
    }
  }

  // --- GUESTBOOK ---
  if (resource === 'guestbook') {
    if ((action === 'list' || action === 'archived') && Array.isArray(data.items)) {
      if (data.items.length === 0) return '방명록 항목이 없습니다.\n';
      const lines = data.items.map(item => {
        if (!isRecord(item)) return String(item);
        return `- [${str(item.id)}] @${str(item.authorNickname ?? item.nickname)} (${str(item.createdAt ?? '')}): ${truncate(str(item.body ?? item.entryCount), 80)}`;
      });
      return `${lines.join('\n')}\n`;
    }
    if (action === 'create' || action === 'update') {
      return `방명록 저장 완료: [${str(data.id)}] ${truncate(str(data.body), 80)}\n`;
    }
  }

  // --- PROFILE ---
  if (resource === 'profile') {
    if (action === 'get' || action === 'edit' || action === 'preview') {
      const profile = isRecord(data.profile) ? data.profile : data;
      const personalSpace = isRecord(data.personalSpace) ? data.personalSpace : null;
      const nickname = str(profile.nickname ?? personalSpace?.nickname ?? data.nickname);
      const colorTheme = str(personalSpace?.colorTheme ?? profile.colorTheme, '-');
      const asciiArt = typeof personalSpace?.asciiArt === 'string'
        ? personalSpace.asciiArt
        : (typeof profile.asciiArt === 'string' ? profile.asciiArt : '');
      const stack = Array.isArray(profile.technologyStack) ? profile.technologyStack.join(', ') : '';
      const prefix = action === 'preview' ? '[미리보기 - 미저장] ' : '';
      const lines = [
        `${prefix}@${nickname} (테마: ${colorTheme})`,
        `상태: ${str(profile.currentStatus, '-')}`,
        `소개: ${str(profile.introduction, '-')}`,
        `스택: ${stack || '-'}`,
        `링크: ${str(profile.projectUrl, '-')}`,
      ];
      if (action === 'preview' && Array.isArray(data.changedFields) && data.changedFields.length > 0) {
        lines.push(`변경 예정: ${data.changedFields.map(f => str(f)).join(', ')}`);
      }
      lines.push(asciiArt ? `ASCII 아트:\n${asciiArt}` : 'ASCII 아트: (없음)');
      return `${lines.join('\n')}\n`;
    }
  }

  // --- NOTICE ---
  if (resource === 'notice') {
    if (action === 'list' && Array.isArray(data.items)) {
      if (data.items.length === 0) return '공지사항이 없습니다.\n';
      return data.items
        .map(n => (isRecord(n) ? `- [${str(n.id)}] (${str(n.publicationState ?? n.state)}) ${str(n.title)}` : String(n)))
        .join('\n') + '\n';
    }
    if (action === 'get') {
      return `[공지 ${str(data.id)}] ${str(data.title)} (${str(data.publicationState ?? data.state)})\n---\n${str(data.body)}\n`;
    }
  }

  // --- CHAT ---
  if (resource === 'chat') {
    if (action === 'history' && Array.isArray(data.items)) {
      if (data.items.length === 0) return '채팅 메시지가 없습니다.\n';
      return data.items
        .map(m => (isRecord(m) ? `[${str(m.sentAt)}] @${str(m.authorNickname)}: ${str(m.body)}` : String(m)))
        .join('\n') + '\n';
    }
    if (action === 'send') {
      return `채팅 전송 완료: [${str(data.id)}] ${truncate(str(data.body), 80)}\n`;
    }
  }

  // --- FOCUS ---
  if (resource === 'focus') {
    if (action === 'ranking' && Array.isArray(data.items)) {
      if (data.items.length === 0) return `집중 랭킹 기록이 없습니다 (${str(data.date)}).\n`;
      const lines = [`[집중 랭킹 · ${str(data.date)}]`];
      for (const item of data.items) {
        if (isRecord(item)) {
          lines.push(`#${str(item.rank)} @${str(item.nickname)} — ${str(item.totalSeconds)}초`);
        }
      }
      return `${lines.join('\n')}\n`;
    }
  }

  // --- OSS ---
  if (resource === 'oss') {
    if (action === 'popular' && Array.isArray(data.items)) {
      const header = formatOssFreshnessHeader(data);
      const body = data.items.length === 0
        ? ['조회된 인기 저장소가 없습니다.']
        : data.items.map(r => (
          isRecord(r)
            ? `- ${str(r.fullName)} ★${str(r.starsCount)} [${str(r.language, '-')}] ${truncate(str(r.description), 70)}`
            : String(r)
        ));
      return `${[...header, ...body].join('\n')}\n`;
    }
    if (action === 'issues' && Array.isArray(data.items)) {
      const header = formatOssFreshnessHeader(data);
      const body = data.items.length === 0
        ? ['조회된 오픈소스 이슈가 없습니다.']
        : data.items.map(i => {
          if (!isRecord(i)) return String(i);
          const repo = isRecord(i.repo) ? i.repo : null;
          const lang = str(i.language ?? repo?.language, '-');
          return `- [${str(i.id)}] ${str(i.title)} (${lang})`;
        });
      return `${[...header, ...body].join('\n')}\n`;
    }
    if (action === 'issue get' && isRecord(data.issue)) {
      const issue = data.issue;
      const header = formatOssFreshnessHeader(data, issue);
      return [
        ...header,
        `[이슈 ${str(issue.id)}] ${str(issue.title)} (${str(issue.sourceState)})`,
        `URL: ${str(issue.sourceUrl)}`,
        '---',
        str(issue.bodyMarkdown ?? issue.bodyExcerpt ?? ''),
      ].join('\n') + '\n';
    }
    if (action === 'issue explain' && isRecord(data.explanation)) {
      const issue = isRecord(data.issue) ? data.issue : undefined;
      const exp = data.explanation;
      const header = formatOssFreshnessHeader(data, issue);
      const lines = [
        ...header,
        `[데모 AI 설명 · mode=${str(exp.mode, 'demo')} · 상태=${str(exp.availabilityState)}]`,
        `이슈: ${str(exp.issueId ?? issue?.id)} · 작성 시점: ${str(exp.demoAuthoredAt, '-')} · 원문 확인: ${str(exp.sourceCheckedAt, '-')}`,
        '---',
      ];
      if (exp.summary) lines.push(`요약: ${str(exp.summary)}`);
      if (exp.unavailableReason) lines.push(`설명 불가 사유: ${str(exp.unavailableReason)}`);
      if (exp.backgroundKnowledge) lines.push(`필요 배경지식: ${str(exp.backgroundKnowledge)}`);
      if (exp.recommendationReason) lines.push(`추천 이유: ${str(exp.recommendationReason)}`);
      if (Array.isArray(exp.evidenceLinks) && exp.evidenceLinks.length > 0) {
        lines.push('근거 링크:');
        for (const link of exp.evidenceLinks) {
          lines.push(`  - ${str(link)}`);
        }
      }
      if (exp.disclaimer) lines.push(`참고: ${str(exp.disclaimer)}`);
      return `${lines.join('\n')}\n`;
    }
    if (action === 'readme' && isRecord(data.readme)) {
      const r = data.readme;
      const header = formatOssFreshnessHeader(data, r);
      const stale = data.stale ? ' [캐시]' : '';
      return [
        ...header,
        `# ${str(r.repoFullName)} README${stale} (checkedAt: ${str(r.checkedAt)})`,
        '---',
        str(r.contentMarkdown),
      ].join('\n') + '\n';
    }
    if (action === 'prs' && Array.isArray(data.items)) {
      const header = formatOssFreshnessHeader(data);
      const body = data.items.length === 0
        ? ['조회된 Pull Request가 없습니다.']
        : data.items.map(pr => (
          isRecord(pr)
            ? `- [${str(pr.id)}] (${str(pr.sourceState)}) ${str(pr.title)} · @${str(pr.authorLogin, '-')}`
            : String(pr)
        ));
      return `${[...header, ...body].join('\n')}\n`;
    }
    if (action === 'pr get' && isRecord(data.pullRequest)) {
      const pr = data.pullRequest;
      const header = formatOssFreshnessHeader(data, pr);
      return [
        ...header,
        `[PR ${str(pr.id)}] ${str(pr.title)} (${str(pr.sourceState)})`,
        `작성자: @${str(pr.authorLogin, '-')} · URL: ${str(pr.sourceUrl ?? pr.htmlUrl)}`,
        `브랜치: ${str(pr.headRef, '?')} -> ${str(pr.baseRef, '?')} · 변경: +${str(pr.additions, '0')}/-${str(pr.deletions, '0')} (${str(pr.changedFiles, '0')} files)`,
        '---',
        str(pr.bodyMarkdown ?? pr.bodyExcerpt ?? ''),
      ].join('\n') + '\n';
    }
  }

  return `${JSON.stringify(data, null, 2)}\n`;
}
