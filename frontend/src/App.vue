<script setup>
import { ref } from 'vue';
import Dashboard from './components/Dashboard.vue';
import ControlPanel from './components/ControlPanel.vue';
import SimulationPanel from './components/SimulationPanel.vue';
import PLCSimulator from './components/PLCSimulator.vue';
import ModbusWriter from './components/ModbusWriter.vue';

const currentPage = ref('master');

const pages = [
  { id: 'master', label: '🔌 主站模式', subtitle: 'Modbus Master' },
  { id: 'slave', label: '🖥️ 从站模式', subtitle: 'PLC Simulator' },
  { id: 'writer', label: '🖊️ 写入模拟', subtitle: 'Write Simulator' },
];
</script>

<template>
  <div class="app-container">
    <header>
      <h1>🛠️ ModbusTCP 工具箱</h1>
      <p>高级模拟与测试工具 | Powered by IoTDB</p>
      
      <!-- 页面切换 -->
      <nav class="page-nav">
        <button 
          v-for="page in pages" 
          :key="page.id"
          class="nav-btn"
          :class="{ active: currentPage === page.id }"
          @click="currentPage = page.id"
        >
          <span class="nav-label">{{ page.label }}</span>
          <span class="nav-subtitle">{{ page.subtitle }}</span>
        </button>
      </nav>
    </header>

    <main>
      <!-- v-show 不会卸载组件，组件始终保持活跃，无需 KeepAlive -->
      <!-- 主站模式 -->
      <div v-show="currentPage === 'master'">
        <Dashboard />
        <div class="grid-layout">
          <ControlPanel />
          <SimulationPanel />
        </div>
      </div>

      <!-- 从站模式 (PLC模拟器) -->
      <div v-show="currentPage === 'slave'">
        <PLCSimulator />
      </div>

      <!-- 写入模拟器 -->
      <div v-show="currentPage === 'writer'">
        <ModbusWriter />
      </div>
    </main>
  </div>
</template>

<style scoped>
header {
  margin-bottom: 2rem;
  text-align: center;
}

header h1 {
  font-size: 2.5rem;
  background: linear-gradient(to right, #38bdf8, #818cf8);
  -webkit-background-clip: text;
  background-clip: text;
  -webkit-text-fill-color: transparent;
  color: transparent;
  margin-bottom: 0.5rem;
}

header p {
  color: var(--text-secondary);
  margin-bottom: 1.5rem;
}

.page-nav {
  display: flex;
  justify-content: center;
  gap: 1rem;
}

.nav-btn {
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid var(--border-color);
  border-radius: 0.75rem;
  padding: 1rem 2rem;
  cursor: pointer;
  transition: all 0.3s ease;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.25rem;
}

.nav-btn:hover {
  background: rgba(255, 255, 255, 0.1);
  border-color: rgba(56, 189, 248, 0.5);
}

.nav-btn.active {
  background: linear-gradient(135deg, rgba(56, 189, 248, 0.2), rgba(129, 140, 248, 0.2));
  border-color: #38bdf8;
}

.nav-label {
  font-size: 1.1rem;
  font-weight: 600;
  color: var(--text-color);
}

.nav-btn.active .nav-label {
  background: linear-gradient(to right, #38bdf8, #818cf8);
  -webkit-background-clip: text;
  background-clip: text;
  -webkit-text-fill-color: transparent;
  color: transparent;
}

.nav-subtitle {
  font-size: 0.75rem;
  color: var(--text-secondary);
}
</style>

