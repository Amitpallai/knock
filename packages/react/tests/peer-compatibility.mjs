import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const require = createRequire(resolve(process.cwd(), "package.json"));
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const sdk = await import(
  pathToFileURL(
    resolve(process.cwd(), "node_modules/@knock/react/dist/index.js"),
  )
);

const markup = renderToStaticMarkup(
  React.createElement(
    sdk.KnockProvider,
    {
      baseUrl: "https://auth.example.com",
      environmentId: "env_peer_test",
      redirectUri: "https://app.example.com/auth/callback",
    },
    React.createElement(sdk.SignIn, { title: "Peer compatibility check" }),
  ),
);

if (!markup.includes("Peer compatibility check")) {
  throw new Error(
    "Knock React components did not render with this React peer.",
  );
}
