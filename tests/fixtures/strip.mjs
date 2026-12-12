// Protocol-2 strip with a delayed acknowledgement after each write.
export function installStrip() {
  const serviceId = '4fafc201-1fb5-459e-8fcc-c5c9c3319123';
  const commandId = 'beb5483e-36e1-4688-b7f5-ea07361b2623';
  const infoId = 'beb5483e-36e1-4688-b7f5-ea07361b2624';
  const statusUuid = 'beb5483e-36e1-4688-b7f5-ea07361b2625';
  const state = {
    lightMode: 'static', brightness: 40, ledCount: 15, pixelCount: 15,
    colorOrder: 'GRB', maxCurrent: 3000, colorOne: 0xff0000, colorTwo: 0x00ff00,
    colorThree: 0x0000ff, speed: 50, intensity: 75, count: 2, direction: 0
  };
  const caps = {
    protocol: 2, statusUuid, pixelPin: 15, currentCeiling: 3000, maxPixels: 1000,
    scene: [2, 6, 512], registry: 1, live: 1, state
  };
  const log = window.testStrip = { state, writes: [], frames: [], pending: 0, peak: 0, closed: [] };
  const bytes = text => new DataView(new TextEncoder().encode(text).buffer);
  const status = Object.assign(new EventTarget(), {
    uuid: statusUuid, async startNotifications() { return this; }, async stopNotifications() { return this; }
  });
  const command = {
    uuid: commandId,
    async writeValueWithResponse(data) {
      const patch = JSON.parse(new TextDecoder().decode(data));
      log.writes.push(patch);
      log.peak = Math.max(log.peak, ++log.pending);
      // The transport completes before the strip has rendered the new frame.
      setTimeout(() => {
        for (const key of Object.keys(state)) if (key in patch) state[key] = patch[key];
        if (patch.scene) state.lightMode = 'scene';
        const { lightMode, brightness, intensity, speed } = state;
        log.frames.push({ lightMode, brightness, intensity, speed, scene: patch.scene });
        --log.pending;
        status.value = bytes('A:' + patch.id);
        status.dispatchEvent(new Event('characteristicvaluechanged'));
      }, 65);
    }
  };
  const device = Object.assign(new EventTarget(), { id: 'mix-strip', name: 'Music Strip' });
  const service = {
    async getCharacteristic(uuid) {
      if (uuid === infoId) return { uuid, async readValue() { return bytes(JSON.stringify(caps)); } };
      if (uuid === commandId) return command;
      if (uuid === statusUuid) return status;
      throw new Error('Unexpected characteristic');
    }
  };
  device.gatt = {
    connected: false,
    async connect() { this.connected = true; return this; },
    async getPrimaryService(uuid) {
      if (uuid !== serviceId) throw new Error('Unexpected service');
      return service;
    },
    disconnect() {
      this.connected = false;
      log.closed.push(log.pending);
      device.dispatchEvent(new Event('gattserverdisconnected'));
    }
  };
  const bluetooth = { getAvailability: async () => true, requestDevice: async () => device };
  Object.defineProperty(navigator, 'bluetooth', { value: bluetooth });
  log.device = device;
  log.mocked = navigator.bluetooth === bluetooth;
}
