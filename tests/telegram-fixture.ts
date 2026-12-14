import { createHmac } from 'node:crypto';
// Used only by the isolated test API; never loaded by the production server.
export const testBotToken = 'isolated-e2e-bot-token-not-real';
export function testInitData(id = 1001) {
  const p = new URLSearchParams({
    auth_date: String(Math.floor(Date.now() / 1000)),
    user: JSON.stringify({ id, first_name: 'Алексей', username: 'test_staff' }),
  });
  const check = [...p.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');
  const key = createHmac('sha256', 'WebAppData').update(testBotToken).digest();
  p.set('hash', createHmac('sha256', key).update(check).digest('hex'));
  return p.toString();
}
