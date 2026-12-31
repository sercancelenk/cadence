// Temporary: which part of a hidden start brings an app to the front on macOS.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'probe-'));
const state = path.join(dir, 'appstate');
execFileSync('swiftc', ['-O', 'scripts/smoke/mac-app-state.swift', '-o', state]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const head = `const e=require('electron');const {app,BrowserWindow}=e;`;
const win = `const w=new BrowserWindow({show:false,webPreferences:{backgroundThrottling:false}});w.loadURL('data:text/html,<input autofocus>');`;
const variants = {
  bare: `app.whenReady().then(()=>{})`,
  window: `app.whenReady().then(()=>{${win}})`,
  windowNoFocus: `app.whenReady().then(()=>{${win.replace('autofocus', '')}})`,
  notification: `app.whenReady().then(()=>{new e.Notification({title:'a',body:'b'}).show()})`,
  tray: `app.whenReady().then(()=>{globalThis.t=new e.Tray(e.nativeImage.createFromPath(process.cwd()+'/build/trayTemplate.png'))})`,
  dockIcon: `app.whenReady().then(()=>{app.dock.setIcon(e.nativeImage.createEmpty())})`,
  accessoryFirst: `app.setActivationPolicy('accessory');app.whenReady().then(()=>{${win}})`,
  accessoryThenRegular: `app.setActivationPolicy('accessory');app.whenReady().then(()=>{${win} setTimeout(()=>app.setActivationPolicy('regular'),1500)})`,
  hideAtReady: `app.whenReady().then(()=>{${win} app.hide()})`,
};
execFileSync('open', ['-a', 'Calculator']);
await sleep(3000);
console.log('user is in', execFileSync(state, ['0'], { encoding: 'utf8' }).trim());
for (const [name, body] of Object.entries(variants)) {
  const main = path.join(dir, name);
  fs.mkdirSync(main);
  fs.writeFileSync(path.join(main, 'package.json'), JSON.stringify({ name: 'probe' + name, main: 'm.js' }));
  fs.writeFileSync(path.join(main, 'm.js'), `${head}app.setPath('userData',${JSON.stringify(path.join(dir, name + '-data'))});${body};setTimeout(()=>app.exit(0),4500);`);
  execFileSync('open', ['-a', 'Calculator']);
  await sleep(700);
  const watch = spawn(state, ['watch', '5']);
  let out = '';
  watch.stdout.on('data', (d) => (out += d));
  await sleep(300);
  execFileSync('open', ['-n', '-g', path.resolve('node_modules/electron/dist/Electron.app'), '--args', main]);
  await new Promise((r) => watch.once('close', r));
  console.log(`${name}: ${out.trim().replace(/\n/g, ' | ')}`);
}
execFileSync('pkill', ['-x', 'Calculator']);
