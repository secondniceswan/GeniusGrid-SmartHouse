#!/usr/bin/env node

const readline = require("readline");

const loads = [
  { current: 1.2, relay: true, wallSwitch: false, wh: 0 },
  { current: 1.8, relay: true, wallSwitch: false, wh: 0 },
  { current: 2.4, relay: true, wallSwitch: false, wh: 0 },
  { current: 3.0, relay: true, wallSwitch: false, wh: 0 },
];

const voltageRms = 220;
const sampleWindowMs = 3000;
let lastTick = Date.now();
let currentLoadIndex = 0;

function help() {
  console.log("");
  console.log("Perintah: on | off | toggle | reset | on1..on4 | off1..off4 | toggle1..toggle4 | sw1..sw4 | help | quit");
  console.log("Output: BEBAN Vrms Irms Pavg VA Wh kWh Relay Saklar");
  console.log("");
}

function printMeasurement(index, elapsedMs) {
  const load = loads[index];
  const irms = load.relay ? load.current : 0;
  const pavgWatts = voltageRms * irms;
  const va = voltageRms * irms;
  load.wh += pavgWatts * (elapsedMs / 3600000);

  console.log(
    `LOAD${index + 1}` +
      `  Vrms=${voltageRms.toFixed(2)}V` +
      `  Irms=${irms.toFixed(3)}A` +
      `  Pavg=${pavgWatts.toFixed(2)}W` +
      `  VA=${va.toFixed(2)}` +
      `  Wh=${load.wh.toFixed(5)}` +
      `  kWh=${(load.wh / 1000).toFixed(8)}` +
      `  Samples=${sampleWindowMs}` +
      `  Relay=${load.relay ? "ON" : "OFF"}` +
      `  Switch=${load.wallSwitch ? "ON" : "OFF"}`
  );
}

function setAll(value) {
  loads.forEach((load) => {
    load.relay = value;
  });
}

function toggleAll() {
  loads.forEach((load) => {
    load.relay = !load.relay;
  });
}

function handleCommand(input) {
  const command = input.trim().toLowerCase();
  if (!command) return;

  if (command === "on") {
    setAll(true);
    console.log("Semua relay ON");
  } else if (command === "off") {
    setAll(false);
    console.log("Semua relay OFF");
  } else if (command === "toggle") {
    toggleAll();
    console.log("Semua relay diubah");
  } else if (command === "reset") {
    loads.forEach((load) => {
      load.wh = 0;
    });
    console.log("Penghitung energi direset");
  } else if (/^(on|off|toggle)\d+$/.test(command)) {
    const index = Number(command.match(/\d+$/)[0]) - 1;
    if (!loads[index]) {
      console.log("Nomor beban tidak dikenal");
      help();
      return;
    }
    if (command.startsWith("on")) loads[index].relay = true;
    if (command.startsWith("off")) loads[index].relay = false;
    if (command.startsWith("toggle")) loads[index].relay = !loads[index].relay;
    console.log(`Relay ${index + 1} ${loads[index].relay ? "ON" : "OFF"}`);
  } else if (/^sw\d+$/.test(command)) {
    const index = Number(command.match(/\d+$/)[0]) - 1;
    if (!loads[index]) {
      console.log("Nomor saklar tidak dikenal");
      help();
      return;
    }
    loads[index].wallSwitch = !loads[index].wallSwitch;
    if (!loads[index].relay) {
      loads[index].relay = true;
      console.log(`Saklar ${index + 1} diubah; relay dilepas untuk ON manual`);
    } else {
      console.log(`Saklar ${index + 1} ${loads[index].wallSwitch ? "ON" : "OFF"}`);
    }
  } else if (command === "help") {
    help();
  } else if (command === "quit" || command === "exit") {
    process.exit(0);
  } else {
    help();
  }
}

function tick() {
  const now = Date.now();
  const elapsedMs = now - lastTick;
  lastTick = now;
  printMeasurement(currentLoadIndex, elapsedMs);
  currentLoadIndex = (currentLoadIndex + 1) % loads.length;
}

console.log("Simulasi Lokal Monitoring Daya AC ESP32-S3");
console.log("Ini simulasi logika lokal, bukan mesin MCU/rangkaian Wokwi.");
help();

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
  terminal: true,
});

rl.on("line", handleCommand);
setInterval(tick, sampleWindowMs);
