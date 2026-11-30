import { randomUUID } from 'node:crypto';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { actionFields, actions, isAction, type Action } from './actions.js';
import { CommunityClient, errorResult } from './api.js';

const tools = (Object.keys(actions) as Action[]).filter(name => actions[name].scope !== 'direct').map(name => {
  const fields = actionFields(name).filter(field => !field.secret);
  const mutation = actions[name].scope !== 'read' && name !== 'reports' && name !== 'deletions';
  return {
    name, description: actions[name].label,
    annotations: { readOnlyHint: !mutation, openWorldHint: name === 'discovery' || name === 'issue' },
    inputSchema: {
      type: 'object' as const, additionalProperties: false,
      properties: {
        ...Object.fromEntries(fields.map(field => [field.key, { type: 'string', description: field.label, ...(field.options ? { enum: field.options } : {}) }])),
        ...(mutation ? { requestId: { type: 'string', description: '동일 작업을 재시도할 때 사용하는 요청 ID' } } : {}),
      },
      required: fields.filter(field => !field.optional).map(field => field.key),
    },
    outputSchema: { type: 'object' as const, properties: { result: {} }, required: ['result'] },
  };
});

export async function startMcp(client: CommunityClient) {
  const server = new Server({ name: 'terminal-world', version: '0.1.0' }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: [...tools, {
      name: 'session_open', description: 'Lobby에서 지속 연결을 시작합니다. 이후 visit, chat, focus_start를 같은 세션에서 호출할 수 있어요.',
      inputSchema: { type: 'object', properties: {} },
    }, {
      name: 'session_close', description: '지속 연결을 닫습니다. 이 연결에서 시작한 집중 구간도 종료됩니다.',
      inputSchema: { type: 'object', properties: {} },
    }, {
      name: 'authorization_help', description: '회원가입, 계정 복구, 비밀번호 확인 또는 MCP 쓰기 승인이 필요한 사용자에게 직접 진행 경로를 안내합니다.',
      inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: true },
    }],
  }));
  server.setRequestHandler(CallToolRequestSchema, async request => {
    let retryId: string | undefined;
    try {
      const { name, arguments: raw = {} } = request.params;
      let result: unknown;
      if (name === 'authorization_help') {
        result = { instructions: 'SSH의 계정 메뉴를 열거나 terminal-world auth --interface mcp를 직접 실행하세요. 비밀번호와 복구 코드는 사용자 터미널에서만 입력하세요.' };
      } else if (name === 'session_open') {
        await client.open();
        result = { connected: true };
      } else if (name === 'session_close') {
        await client.close();
        result = { connected: false };
      } else {
        if (!isAction(name) || actions[name].scope === 'direct') throw new Error('Unsupported tool');
        const { requestId, ...args } = raw;
        retryId = actions[name].scope === 'read' ? undefined : typeof requestId === 'string' ? requestId : randomUUID();
        result = await client.call(name, args, retryId);
      }
      return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: { result } };
    } catch (failure) {
      const error = errorResult(failure);
      const result = { error, ...(error.code === 'UNCONFIRMED' && retryId ? { requestId: retryId } : {}) };
      return { isError: true, content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: { result } };
    }
  });
  const heartbeat = setInterval(() => {
    if (client.session) void client.call('heartbeat').catch(() => { client.session = undefined; });
  }, 8_000).unref();
  server.onclose = () => { clearInterval(heartbeat); void client.close().catch(() => {}); };
  await server.connect(new StdioServerTransport());
}
