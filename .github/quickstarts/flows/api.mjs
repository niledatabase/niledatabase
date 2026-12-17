// Drizzle and Prisma quickstarts: the curl walkthrough from their docs pages, with checks.
// Runs as: node api.mjs <app url>
const [base] = process.argv.slice(2);
const tenantId = crypto.randomUUID();

async function call(method, path, body) {
  const response = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok)
    throw new Error(
      `${method} ${path} returned ${response.status}: ${text.slice(0, 300)}`,
    );
  return JSON.parse(text);
}

function check(ok, message) {
  if (!ok) throw new Error(message);
}

try {
  await call('POST', '/api/tenants', {
    name: 'my first customer',
    id: tenantId,
  });
  const tenants = await call('GET', '/api/tenants');
  check(
    tenants.some((tenant) => tenant.id === tenantId),
    'GET /api/tenants is missing the new tenant',
  );
  console.log('api: created a tenant');

  await call('POST', `/api/tenants/${tenantId}/todos`, {
    title: 'feed the cat',
    complete: false,
  });
  const todos = await call('GET', `/api/tenants/${tenantId}/todos`);
  const todo = todos.find((item) => item.title === 'feed the cat');
  check(todo, "the tenant's todos are missing the new todo");
  check(
    todo.estimate === 'about 2 hours',
    `the todo's estimate is ${JSON.stringify(todo.estimate)}`,
  );
  console.log('api: added a todo with an AI estimate');

  const allTodos = await call('GET', '/insecure/all_todos');
  check(
    allTodos.some((item) => item.title === 'feed the cat'),
    'GET /insecure/all_todos is missing the new todo',
  );
  console.log('api: listed todos for all tenants');
  console.log('api: flow passed');
} catch (error) {
  console.error(`api: flow failed: ${error.message}`);
  process.exitCode = 1;
}
