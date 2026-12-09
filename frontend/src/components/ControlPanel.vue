<script setup>
import { state, socket, api } from '../services/api';
import { ref, computed, onMounted, onUnmounted, nextTick, watch } from 'vue';

const activeTab = ref('holding');
const writeAddress = ref(0);
const writeValue = ref(0);
const writeType = ref('UInt16');

const pollingStart = ref(0);
const pollingCount = ref(100);
const pollingInterval = ref(200);

const alarms = ref([]);
const logs = ref([]);
const logContainer = ref(null);

const tabs = [
  { id: 'holding', label: 'Holding Registers (4xxxx)', isBit: false, writable: true },
  { id: 'input', label: 'Input Registers (3xxxx)', isBit: false, writable: false },
  { id: 'coils', label: 'Coils (0xxxx)', isBit: true, writable: true },
  { id: 'discrete', label: 'Discrete Inputs (1xxxx)', isBit: true, writable: false },
];

const currentTabMeta = computed(() => tabs.find(t => t.id === activeTab.value) || tabs[0]);
const dataTypes = ['UInt16', 'Int16', 'Int32', 'Float32'];

const currentRegisters = computed(() => {
  return state.registers[activeTab.value] || {};
});

// Helper to convert UInt16 to Int16
function toInt16(uint16) {
  return (uint16 << 16) >> 16;
}

// Helper to parse Float32 from two UInt16s (Big Endian)
function toFloat32(high, low) {
  if (high === undefined || low === undefined) return 'N/A';
  const buf = new ArrayBuffer(4);
  const view = new DataView(buf);
  view.setUint16(0, high, false); // Big Endian
  view.setUint16(2, low, false);
  return view.getFloat32(0, false).toFixed(4); // Big Endian
}

const sortedRegisters = computed(() => {
  const regs = currentRegisters.value;
  const addresses = Object.keys(regs).map(Number).sort((a, b) => a - b);
  const isBitTab = currentTabMeta.value.isBit;
  
  return addresses.map((addr) => {
    const val = regs[addr];
    if (isBitTab) {
      const bitOn = Boolean(val);
      return {
        address: addr,
        value: bitOn ? 'ON (1)' : 'OFF (0)',
        hex: bitOn ? '0x0001' : '0x0000',
        bin: bitOn ? '1' : '0',
        int16: bitOn ? 1 : 0,
        float32: '-'
      };
    }

    const nextVal = regs[addr + 1]; // For Float32 calculation
    
    return {
      address: addr,
      value: val,
      hex: '0x' + (val || 0).toString(16).toUpperCase().padStart(4, '0'),
      bin: (val || 0).toString(2).padStart(16, '0'),
      int16: toInt16(val),
      float32: toFloat32(val, nextVal)
    };
  });
});

async function writeData() {
  if (!currentTabMeta.value.writable) {
    alert('当前寄存器区为只读区，无法写入');
    return;
  }
  try {
    const valToWrite = currentTabMeta.value.isBit ? Boolean(writeValue.value) : writeValue.value;
    await api.writeRegister(activeTab.value, writeAddress.value, valToWrite, writeType.value);
  } catch (e) {
    alert('Write failed: ' + e.message);
  }
}

async function updatePolling() {
  try {
    await api.setPollingRanges(
      [{ type: activeTab.value, start: pollingStart.value, count: pollingCount.value }],
      pollingInterval.value
    );
  } catch (e) {
    alert('Failed to read: ' + e.message);
  }
}

function handleAlarm(alarm) {
  alarms.value.unshift(alarm);
  if (alarms.value.length > 50) alarms.value.pop();
}

function handleLog(log) {
  logs.value.push(log);
  if (logs.value.length > 100) logs.value.shift();
  
  // Auto-scroll
  nextTick(() => {
    if (logContainer.value) {
      logContainer.value.scrollTop = logContainer.value.scrollHeight;
    }
  });
}

// Sync state from backend

function syncState() {
  if (state.polling) {
    if (state.polling.interval) pollingInterval.value = state.polling.interval;
    if (state.polling.ranges && state.polling.ranges.length > 0) {
      pollingStart.value = state.polling.ranges[0].start;
      pollingCount.value = state.polling.ranges[0].count;
    }
  }
}

onMounted(() => {
  socket.on('alarm', handleAlarm);
  socket.on('log', handleLog);
  syncState();
});

watch(() => state.polling, () => {
   syncState();
}, { deep: true });

onUnmounted(() => {
  socket.off('alarm', handleAlarm);
  socket.off('log', handleLog);
});
</script>

<template>
  <div class="glass-panel control-panel">
    <div class="header">
      <h2>🎛️ Control Panel</h2>
      <div class="tabs">
        <button 
          v-for="tab in tabs" 
          :key="tab.id"
          class="tab-btn"
          :class="{ active: activeTab === tab.id }"
          @click="activeTab = tab.id"
        >
          {{ tab.label }}
        </button>
      </div>
    </div>

    <div class="grid-layout">
      <div class="left-col">
        <!-- Read Data Section -->
        <div class="section polling-section">
          <h3>📖 Read Data</h3>
          <div class="form-row">
            <div class="input-group">
              <label>Start Address</label>
              <input v-model.number="pollingStart" type="number" style="width: 80px">
            </div>
            <div class="input-group">
              <label>Length</label>
              <input v-model.number="pollingCount" type="number" :max="currentTabMeta.isBit ? 2000 : 125" style="width: 80px">
            </div>
            <div class="input-group">
              <label>Interval (ms)</label>
              <input v-model.number="pollingInterval" type="number" min="100" style="width: 80px">
            </div>
            <button class="btn" @click="updatePolling">Read / Set</button>
          </div>
        </div>

        <!-- Write Section -->
        <div class="section write-section">
          <h3>✍️ Manual Write</h3>
          <div class="form-row">
            <div class="input-group">
              <label>Addr</label>
              <input v-model.number="writeAddress" type="number" style="width: 80px">
            </div>
            <div class="input-group">
              <label>Type</label>
              <select v-model="writeType">
                <option v-for="t in dataTypes" :key="t" :value="t">{{ t }}</option>
              </select>
            </div>
            <div class="input-group">
              <label>Val</label>
              <input v-model.number="writeValue" type="number" step="any" style="width: 100px">
            </div>
            <button class="btn" @click="writeData" :disabled="!state.isConnected || !currentTabMeta.writable">Write</button>
          </div>
        </div>
      </div>

      <div class="right-col">
        <!-- Alarm Area -->
        <div class="section alarm-section">
          <h3>🚨 Alarms</h3>
          <div class="alarm-list">
            <div v-for="(alarm, idx) in alarms" :key="idx" class="alarm-item">
              <span class="time">{{ new Date(alarm.timestamp).toLocaleTimeString() }}</span>
              <span class="msg">{{ alarm.message }}</span>
            </div>
            <div v-if="alarms.length === 0" class="empty-alarm">No alarms</div>
          </div>
        </div>
      </div>
    </div>

    <!-- Monitor Section (Rich Table View) -->
    <div class="section monitor-section">
      <h3>📊 Register List</h3>
      <div class="table-container">
        <table>
          <thead>
            <tr>
              <th>Address</th>
              <th>UInt16</th>
              <th>Hex</th>
              <th>Bin</th>
              <th>Int16</th>
              <th>Float32 (Big Endian)</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="reg in sortedRegisters" :key="reg.address">
              <td>{{ reg.address }}</td>
              <td class="val-dec">{{ reg.value }}</td>
              <td class="val-hex">{{ reg.hex }}</td>
              <td class="val-bin">{{ reg.bin }}</td>
              <td class="val-int">{{ reg.int16 }}</td>
              <td class="val-float">{{ reg.float32 }}</td>
            </tr>
            <tr v-if="sortedRegisters.length === 0">
              <td colspan="6" class="empty-table">No data available</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- Log View -->
    <div class="section log-section">
      <h3>📜 Communication Log</h3>
      <div class="log-container" ref="logContainer">
        <div v-for="(log, idx) in logs" :key="idx" class="log-item" :class="log.direction">
          <span class="time">[{{ new Date(log.timestamp).toLocaleTimeString() }}]</span>
          <span class="dir">{{ log.direction === 'TX' ? '➡️' : '⬅️' }}</span>
          <span class="msg">{{ log.message }}</span>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.control-panel {
  margin-bottom: 2rem;
}

.header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 1.5rem;
}

.tabs {
  display: flex;
  gap: 0.5rem;
  background: rgba(0,0,0,0.2);
  padding: 0.25rem;
  border-radius: 0.5rem;
}

.tab-btn {
  background: transparent;
  border: none;
  color: var(--text-secondary);
  padding: 0.5rem 1rem;
  border-radius: 0.25rem;
  cursor: pointer;
}

.tab-btn.active {
  background: var(--accent-color);
  color: #0f172a;
}

.section {
  background: rgba(255,255,255,0.03);
  padding: 1rem;
  border-radius: 0.5rem;
  margin-bottom: 1.5rem;
}

.section h3 {
  font-size: 1rem;
  margin-bottom: 1rem;
  color: var(--text-secondary);
}

.form-row {
  display: flex;
  gap: 0.5rem;
  align-items: flex-end;
  flex-wrap: wrap;
}

.table-container {
  max-height: 400px;
  overflow-y: auto;
}

table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.9rem;
}

th, td {
  padding: 0.5rem;
  text-align: left;
  border-bottom: 1px solid var(--border-color);
}

th {
  color: var(--text-secondary);
  font-weight: 600;
  position: sticky;
  top: 0;
  background: #1e293b; 
}

.val-dec { color: var(--accent-color); font-weight: 600; }
.val-hex { color: #a5b4fc; font-family: monospace; }
.val-bin { color: #818cf8; font-family: monospace; font-size: 0.8rem; }
.val-int { color: #c084fc; }
.val-float { color: #34d399; }

.empty-table {
  text-align: center;
  color: var(--text-secondary);
  padding: 2rem;
}

.alarm-list, .log-container {
  max-height: 150px;
  overflow-y: auto;
  font-family: monospace;
  font-size: 0.85rem;
}

.alarm-item {
  padding: 0.25rem 0.5rem;
  border-bottom: 1px solid rgba(255,255,255,0.05);
  color: var(--danger-color);
}

.log-item {
  padding: 0.25rem 0.5rem;
  border-bottom: 1px solid rgba(255,255,255,0.05);
  color: var(--text-secondary);
}

.log-item.TX { color: #34d399; }
.log-item.RX { color: #60a5fa; }

.grid-layout {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 1.5rem;
}

@media (max-width: 768px) {
  .grid-layout {
    grid-template-columns: 1fr;
  }
}
</style>
