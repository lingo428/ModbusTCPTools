<script setup>
import { state, api } from '../services/api';
import { ref } from 'vue';

const host = ref('127.0.0.1');
const port = ref(502);
const unitId = ref(1);
const isConnecting = ref(false);

async function toggleConnection() {
  if (state.isConnected) {
    await api.disconnect();
  } else {
    isConnecting.value = true;
    try {
      await api.connect(host.value, port.value, unitId.value);
    } catch (e) {
      alert('Connection failed: ' + e.message);
    } finally {
      isConnecting.value = false;
    }
  }
}
</script>

<template>
  <div class="glass-panel dashboard">
    <div class="header">
      <h2>🔌 Connection Status</h2>
      <div class="status-indicator" :class="{ connected: state.isConnected }">
        {{ state.isConnected ? 'Connected' : 'Disconnected' }}
      </div>
    </div>
    
    <div class="connection-form">
      <div class="input-group">
        <label>Host</label>
        <input v-model="host" type="text" placeholder="127.0.0.1" :disabled="state.isConnected">
      </div>
      <div class="input-group">
        <label>Port</label>
        <input v-model.number="port" type="number" placeholder="502" :disabled="state.isConnected">
      </div>
      <div class="input-group">
        <label>Slave ID</label>
        <input v-model.number="unitId" type="number" placeholder="1" :disabled="state.isConnected">
      </div>
      <button class="btn" :class="state.isConnected ? 'btn-danger' : 'btn-success'" @click="toggleConnection" :disabled="isConnecting">
        {{ state.isConnected ? 'Disconnect' : (isConnecting ? 'Connecting...' : 'Connect') }}
      </button>
    </div>

    <div class="stats grid-layout" style="margin-top: 1rem;">
      <div class="stat-card">
        <div class="label">Holding Registers</div>
        <div class="value">{{ Object.keys(state.registers.holding).length }}</div>
      </div>
      <div class="stat-card">
        <div class="label">Coils</div>
        <div class="value">{{ Object.keys(state.registers.coils).length }}</div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.dashboard {
  margin-bottom: 2rem;
}

.header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 1.5rem;
}

.status-indicator {
  padding: 0.25rem 0.75rem;
  border-radius: 1rem;
  background-color: var(--danger-color);
  color: white;
  font-size: 0.875rem;
  font-weight: 600;
}

.status-indicator.connected {
  background-color: var(--success-color);
}

.connection-form {
  display: flex;
  gap: 1rem;
  align-items: flex-end;
}

.input-group {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.input-group label {
  font-size: 0.875rem;
  color: var(--text-secondary);
}

.stat-card {
  background: rgba(255, 255, 255, 0.05);
  padding: 1rem;
  border-radius: 0.5rem;
  text-align: center;
}

.stat-card .label {
  font-size: 0.875rem;
  color: var(--text-secondary);
}

.stat-card .value {
  font-size: 1.5rem;
  font-weight: 700;
  color: var(--accent-color);
}
</style>
