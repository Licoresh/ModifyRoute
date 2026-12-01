const { contextBridge } = require("electron");

contextBridge.exposeInMainWorld("modifyRouteDesktop", {
  isDesktop: true,
  platform: process.platform,
  version: "1.0.0",
});
