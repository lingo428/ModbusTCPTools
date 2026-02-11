<script setup>
import { state, api } from '../services/api';
import { ref, onMounted, watch, computed } from 'vue';

const scenarioName = ref('Scenario_1');
const scenarios = ref([]);
const selectedScenario = ref('');

const playbackLoop = ref(false);
const playbackSpeed = ref(1.0);

// Preview Data State
const showPreview = ref(false);
const previewData = ref([]);
const previewLoading = ref(false);

// Recording Config
const recordConfig = ref({
  startAddress: 0,
  count: 100
});

async function loadScenarios() {
  try {
    const res = await api.getScenarios();
    scenarios.value = res.data.scenarios;
  } catch (e) {
    console.error('Failed to load scenarios', e);
  }
}

async function toggleRecording() {
  if (state.isRecording) {
    await api.stopRecording();
    await loadScenarios();
  } else {
    if (!scenarioName.value) return alert('请输入场景名称');
    
    // Validate config
    const start = parseInt(recordConfig.value.startAddress);
    const count = parseInt(recordConfig.value.count);
    
    if (isNaN(start) || start < 0) return alert('无效的起始地址');
    if (isNaN(count) || count <= 0) return alert('无效的数量');

    await api.startRecording(scenarioName.value, [{ start, count }]);
  }
}

async function togglePlayback() {
  if (state.isPlaying) {
    await api.stopPlayback();
  } else {
    if (!selectedScenario.value) return alert('请选择一个场景');
    await api.startPlayback(selectedScenario.value);
  }
}

async function previewScenario() {
  if (!selectedScenario.value) return alert('请选择一个场景');

  showPreview.value = true;
  previewLoading.value = true;
  previewData.value = [];

  try {
    const res = await api.getScenarioData(selectedScenario.value);
    if (res.data.success) {
      previewData.value = res.data.data;
    }
  } catch (e) {
    console.error('Failed to load scenario data', e);
    alert('加载数据失败');
  } finally {
    previewLoading.value = false;
  }
}

async function deleteScenario() {
  if (!selectedScenario.value) return alert('请选择一个场景');
  if (!confirm(`确定要删除场景 "${selectedScenario.value}" 吗？此操作不可恢复。`)) return;

  try {
    await api.deleteScenario(selectedScenario.value);
    selectedScenario.value = '';
    await loadScenarios();
  } catch (e) {
    console.error('Failed to delete scenario', e);
    alert('删除失败');
  }
}

const formattedPreviewData = computed(() => {
  if (!previewData.value.length) return [];
  const start = previewData.value[0].timestamp;
  return previewData.value.map(item => ({
    ...item,
    relativeTime: (item.timestamp - start) + 'ms'
  }));
});

watch([playbackLoop, playbackSpeed], async () => {
  await api.setPlaybackSettings(playbackLoop.value, playbackSpeed.value);
});

onMounted(() => {
  loadScenarios();
});
</script>

<template>
  <div class="glass-panel simulation-panel">
    <div class="header">
      <h2>📼 模拟与回放</h2>
    </div>

    <div class="grid-layout">
      <!-- Recording Section -->
      <div class="section">
        <h3>🔴 数据录制</h3>
        <p class="desc">将当前的 Modbus 通信数据录制存储到 IoTDB。</p>
        
        <div class="controls-col">
          <div class="input-group">
            <label>场景名称</label>
            <input v-model="scenarioName" type="text" placeholder="例如: 故障复现" :disabled="state.isRecording">
          </div>
          <div class="input-row">
            <div class="input-group">
              <label>起始地址</label>
              <input v-model.number="recordConfig.startAddress" type="number" min="0" :disabled="state.isRecording">
            </div>
            <div class="input-group">
              <label>数量</label>
              <input v-model.number="recordConfig.count" type="number" min="1" :disabled="state.isRecording">
            </div>
            <div class="input-group info">
              <label>范围</label>
              <span>{{ recordConfig.startAddress }} - {{ recordConfig.startAddress + recordConfig.count - 1 }}</span>
            </div>
          </div>
          <button 
            class="btn full-width" 
            :class="state.isRecording ? 'btn-danger' : 'btn-success'"
            @click="toggleRecording"
            :disabled="!state.isConnected && !state.isRecording"
          >
            {{ state.isRecording ? '停止录制' : '开始录制' }}
          </button>
        </div>

        <div v-if="state.isRecording" class="recording-indicator">
          正在录制数据...
        </div>
      </div>

      <!-- Playback Section -->
      <div class="section">
        <h3>▶️ 数据回放</h3>
        <p class="desc">将录制的场景数据写回到设备中复现。</p>
        
        <div class="settings-row">
          <div class="input-group">
            <label>循环播放</label>
            <input v-model="playbackLoop" type="checkbox">
          </div>
          <div class="input-group">
            <label>播放倍速</label>
            <select v-model.number="playbackSpeed">
              <option :value="0.5">0.5x</option>
              <option :value="1.0">1.0x</option>
              <option :value="2.0">2.0x</option>
              <option :value="5.0">5.0x</option>
            </select>
          </div>
        </div>

        <div class="controls">
          <select v-model="selectedScenario" :disabled="state.isPlaying">
            <option value="" disabled>选择回放场景</option>
            <option v-for="s in scenarios" :key="s" :value="s">{{ s }}</option>
          </select>
          <button
            class="btn"
            @click="previewScenario"
            :disabled="!selectedScenario || state.isPlaying"
            title="预览数据"
          >
            预览
          </button>
          <button
            class="btn btn-danger"
            @click="deleteScenario"
            :disabled="!selectedScenario || state.isPlaying || state.isRecording"
            title="删除场景"
          >
            删除
          </button>
          <button
            class="btn"
            :class="state.isPlaying ? 'btn-danger' : 'btn-success'"
            @click="togglePlayback"
            :disabled="!state.isConnected"
          >
            {{ state.isPlaying ? '停止回放' : '开始回放' }}
          </button>
        </div>
        <div v-if="state.isPlaying" class="playback-indicator">
          正在回放场景数据...
        </div>
      </div>
    </div>

    <!-- Data Preview Modal -->
    <div v-if="showPreview" class="modal-overlay" @click.self="showPreview = false">
      <div class="modal-content glass-panel">
        <div class="modal-header">
          <h3>📊 数据预览: {{ selectedScenario }}</h3>
          <button class="close-btn" @click="showPreview = false">×</button>
        </div>
        
        <div v-if="previewLoading" class="loading">
          加载中...
        </div>
        
        <div v-else-if="formattedPreviewData.length === 0" class="empty">
          暂无数据
        </div>

        <div v-else class="table-container">
          <table>
            <thead>
              <tr>
                <th>时间偏移</th>
                <th>类型</th>
                <th>地址</th>
                <th>值</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(item, idx) in formattedPreviewData" :key="idx">
                <td>{{ item.relativeTime }}</td>
                <td>{{ item.type }}</td>
                <td>{{ item.address }}</td>
                <td class="value-cell">{{ item.value }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.simulation-panel {
  margin-bottom: 2rem;
}

.section {
  background: rgba(255,255,255,0.03);
  padding: 1.5rem;
  border-radius: 0.5rem;
}

.desc {
  color: var(--text-secondary);
  font-size: 0.875rem;
  margin-bottom: 1rem;
}

.controls-col {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  margin-bottom: 1rem;
}

.input-row {
  display: flex;
  gap: 1rem;
}

.input-group {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  flex: 1;
}

.input-group label {
  font-size: 0.75rem;
  color: var(--text-secondary);
}

.input-group.info {
  justify-content: center;
  align-items: center;
  background: rgba(255,255,255,0.05);
  border-radius: 4px;
}

.input-group.info span {
  font-family: monospace;
  color: var(--accent-color);
}

.full-width {
  width: 100%;
}

.controls input, .controls select {
  flex: 1;
}

.settings-row {
  display: flex;
  gap: 1.5rem;
  margin-bottom: 1rem;
  align-items: center;
}

.settings-row .input-group {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.recording-indicator, .playback-indicator {
  color: var(--accent-color);
  font-size: 0.875rem;
  animation: pulse 2s infinite;
}

@keyframes pulse {
  0% { opacity: 1; }
  50% { opacity: 0.5; }
  100% { opacity: 1; }
}

/* Modal Styles */
.modal-overlay {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: rgba(0, 0, 0, 0.7);
  display: flex;
  justify-content: center;
  align-items: center;
  z-index: 1000;
  backdrop-filter: blur(4px);
}

.modal-content {
  width: 600px;
  max-width: 90vw;
  max-height: 80vh;
  display: flex;
  flex-direction: column;
  background: #1e293b; /* Fallback for glass-panel var */
  background: var(--glass-bg);
  margin: 0; /* Override glass-panel margin */
}

.modal-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 1rem;
  border-bottom: 1px solid var(--glass-border);
  padding-bottom: 0.5rem;
}

.close-btn {
  background: none;
  border: none;
  color: var(--text-secondary);
  font-size: 1.5rem;
  cursor: pointer;
  padding: 0 0.5rem;
}

.close-btn:hover {
  color: var(--text-primary);
}

.table-container {
  overflow-y: auto;
  flex: 1;
}

table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.9rem;
}

th, td {
  padding: 0.75rem;
  text-align: left;
  border-bottom: 1px solid var(--glass-border);
}

th {
  background: rgba(255, 255, 255, 0.05);
  position: sticky;
  top: 0;
}

.value-cell {
  font-family: monospace;
  color: var(--accent-color);
}

.loading, .empty {
  padding: 2rem;
  text-align: center;
  color: var(--text-secondary);
}
</style>
