// The database tests create and drop databases and change the passwords of
// roles, so they refuse any Postgres that is not on this machine. The address
// may hold nothing that sends the connection elsewhere: node-postgres lets a
// parameter such as ?host= overrule the host in front.
const loopback = new Set(["127.0.0.1", "localhost", "[::1]"]);

export function localTestUrl(value: string | undefined): URL {
  if (!value) {
    throw new Error("Set TEST_DATABASE_URL: see postgres-test in compose.dev.yml.");
  }
  const url = new URL(value);
  if (!loopback.has(url.hostname) || url.search !== "" || url.hash !== "") {
    throw new Error("TEST_DATABASE_URL must point to a Postgres on this machine, without parameters.");
  }
  return url;
}
