// Checks that Row Level Security isolates users. Runs inside a transaction that is rolled back:
// nothing is left in the database. Usage: npm run db:verify
import pg from "pg";

const client = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false } });
await client.connect();

const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";
const as = (uid) =>
  client.query(`select set_config('request.jwt.claims', $1, true), set_config('role', 'authenticated', true)`, [
    JSON.stringify({ sub: uid, role: "authenticated" }),
  ]);
const results = [];
const check = (name, ok) => results.push(`${ok ? "PASS" : "FAIL"}  ${name}`);

try {
  await client.query("begin");
  await client.query(
    `insert into auth.users (id, aud, role, email) values ($1, 'authenticated', 'authenticated', 'rls-test-a@example.invalid'), ($2, 'authenticated', 'authenticated', 'rls-test-b@example.invalid')`,
    [A, B],
  );

  await as(A);
  await client.query(`insert into public.conversations (id, messages, updated_at) values ('c1', '[]', 1)`);
  check("user A can create and read their own chat", (await client.query("select * from public.conversations")).rowCount === 1);

  await as(B);
  check("user B cannot see user A's chat", (await client.query("select * from public.conversations")).rowCount === 0);
  check("user B cannot change user A's chat", (await client.query(`update public.conversations set messages = '[1]'`)).rowCount === 0);
  check("user B cannot delete user A's chat", (await client.query(`delete from public.conversations`)).rowCount === 0);

  await client.query("savepoint s");
  try {
    await client.query(`insert into public.conversations (id, user_id, messages, updated_at) values ('c2', $1, '[]', 1)`, [A]);
    check("user B cannot write a chat in user A's name", false);
  } catch {
    check("user B cannot write a chat in user A's name", true);
    await client.query("rollback to savepoint s");
  }

  await client.query(`select set_config('role', 'anon', true), set_config('request.jwt.claims', '{"role":"anon"}', true)`);
  await client.query("savepoint s2");
  try {
    await client.query("select * from public.conversations");
    check("signed-out visitors have no access", false);
  } catch {
    check("signed-out visitors have no access", true);
    await client.query("rollback to savepoint s2");
  }
} finally {
  await client.query("rollback");
  await client.end();
}

console.log(results.join("\n"));
if (results.some((r) => r.startsWith("FAIL"))) process.exit(1);
