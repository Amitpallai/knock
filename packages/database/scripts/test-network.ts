import "dotenv/config";
import dns from "node:dns/promises";
import net from "node:net";

async function main() {
  const raw = process.env.DATABASE_URL;

  if (!raw) {
    throw new Error("DATABASE_URL is missing.");
  }

  const url = new URL(raw);

  const host = url.hostname;
  const port = Number(url.port || 5432);

  console.log("Neon connection diagnostics");
  console.log("----------------------------");
  console.log("Hostname:", host);
  console.log("Port:", port);
  console.log("SSL mode:", url.searchParams.get("sslmode") ?? "not specified");

  try {
    const addresses = await dns.lookup(host, { all: true });
    console.log("\nDNS resolution successful:");
    console.log(addresses);
  } catch (error) {
    console.error("\nDNS resolution failed:", error);
    return;
  }

  console.log("\nTesting TCP connection...");

  await new Promise<void>((resolve, reject) => {
    const socket = net.createConnection({ host, port });

    socket.setTimeout(8000);

    socket.once("connect", () => {
      console.log("TCP connection successful!");
      socket.destroy();
      resolve();
    });

    socket.once("timeout", () => {
      socket.destroy();
      reject(new Error("Connection timed out."));
    });

    socket.once("error", reject);
  });
}

main().catch((error) => {
  console.error("\nNetwork diagnostic failed:");
  console.error(error.message);
  process.exitCode = 1;
});
