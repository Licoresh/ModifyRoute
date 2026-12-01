const { app, BrowserWindow, clipboard, Menu, shell } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const { pathToFileURL } = require("node:url");

let mainWindow = null;
let gatewayServer = null;
let gatewayStore = null;
let gatewayUrl = "http://127.0.0.1:3080";

function resolveAppPaths() {
  if (app.isPackaged) {
    return {
      backendApp: path.join(process.resourcesPath, "backend", "dist", "app.js"),
      honoServer: path.join(process.resourcesPath, "node_modules", "@hono", "node-server", "dist", "index.mjs"),
      frontendDist: path.join(process.resourcesPath, "frontend", "dist"),
    };
  }
  const root = path.resolve(__dirname, "..");
  return {
    backendApp: path.join(root, "backend", "dist", "app.js"),
    honoServer: path.join(root, "node_modules", "@hono", "node-server", "dist", "index.mjs"),
    frontendDist: path.join(root, "frontend", "dist"),
  };
}

async function startEmbeddedGateway() {
  const paths = resolveAppPaths();
  if (!fs.existsSync(paths.backendApp) || !fs.existsSync(paths.frontendDist)) {
    throw new Error(
      `Build artifacts missing. Run "npm run build" in ModifyRoute before launching desktop.\nExpected:\n- ${paths.backendApp}\n- ${paths.frontendDist}`
    );
  }

  const { createModifyRouteApp } = await import(pathToFileURL(paths.backendApp).href);
  const { serve } = await import(pathToFileURL(paths.honoServer).href);

  const dataDir = path.join(app.getPath("userData"), "data");
  const runtime = await createModifyRouteApp(
    {
      host: "127.0.0.1",
      port: Number(process.env.PORT || 3080),
      dataDir,
    },
    paths.frontendDist
  );
  gatewayStore = runtime.store;

  const tryListen = (port) =>
    new Promise((resolve, reject) => {
      const srv = serve({ fetch: runtime.app.fetch, hostname: "127.0.0.1", port });
      srv.once("listening", () => resolve(srv));
      srv.once("error", reject);
    });

  try {
    gatewayServer = await tryListen(Number(process.env.PORT || 3080));
  } catch {
    gatewayServer = await tryListen(0);
  }

  const addr = gatewayServer.address();
  gatewayUrl = `http://127.0.0.1:${addr.port}`;
  console.log(`[ModifyRoute Desktop] Embedded gateway listening on ${gatewayUrl}`);
  return gatewayUrl;
}

function buildMenu() {
  const template = [
    {
      label: "ModifyRoute",
      submenu: [
        {
          label: "Copy Gateway Endpoint (/v1)",
          click: () => clipboard.writeText(`${gatewayUrl}/v1`),
        },
        {
          label: "Open in Default Browser",
          click: () => shell.openExternal(gatewayUrl),
        },
        { type: "separator" },
        { role: "reload" },
        { role: "toggleDevTools" },
        { type: "separator" },
        { role: "quit" },
      ],
    },
    { role: "editMenu" },
    { role: "viewMenu" },
    { role: "windowMenu" },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function createWindow() {
  const url = await startEmbeddedGateway();
  buildMenu();

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 920,
    minHeight: 620,
    title: "ModifyRoute — Personal AI Gateway",
    backgroundColor: "#f3f1e9",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://") || url.startsWith("http://")) {
      shell.openExternal(url);
    }
    return { action: "deny" };
  });

  await mainWindow.loadURL(url);

  // Smoke-test mode for automated CI verification
  if (process.env.MODIFYROUTE_DESKTOP_SMOKE === "1") {
    setTimeout(() => {
      console.log(`[ModifyRoute Desktop] Smoke test passed (${url})`);
      app.quit();
    }, 1500);
  }

  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

app.whenReady().then(createWindow).catch((err) => {
  console.error("[ModifyRoute Desktop] Startup failed:", err);
  app.exit(1);
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("before-quit", async () => {
  if (gatewayServer) {
    gatewayServer.close();
    gatewayServer = null;
  }
  if (gatewayStore) {
    await gatewayStore.close().catch(() => {});
    gatewayStore = null;
  }
});
