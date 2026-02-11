<script setup>
import { state, api } from '../services/api';
import { ref, computed, onMounted, reactive } from 'vue';

// 连接设置
const host = ref('127.0.0.1');
const port = ref(502);
const unitId = ref(1);
const isConnecting = ref(false);

// 寄存器网格配置
const pageSize = 100; // 10x10
const currentPage = ref(0);
const totalRegisters = ref(1000);

// 选中的寄存器
const selectedCells = ref(new Set());
const lastSelectedCell = ref(null);

// 弹窗控制
const showTaskModal = ref(false);
const showPIDModal = ref(false);
const editingTask = ref(null);
const editingPID = ref(null);

// 任务表单
const taskForm = reactive({
  addresses: [],
  dataType: 'UInt16',
  writeMode: 'fixed',
  value: 0,
  interval: 1000,
  min: 0,
  max: 65535,
  step: 1,
  period: 1000
});

// PID 表单
const pidForm = reactive({
  name: '',
  feedbackAddress: 0,
  outputAddress: 0,
  setpoint: 0,
  kp: 1.0,
  ki: 0,
  kd: 0,
  outputMin: 0,
  outputMax: 65535,
  sampleTime: 100
});

// 写入模式定义
const writeModes = [
  { id: 'fixed', label: '固定值', icon: '●' },
  { id: 'increment', label: '自增', icon: '▲' },
  { id: 'decrement', label: '自减', icon: '▼' },
  { id: 'random', label: '随机', icon: '?' },
  { id: 'sine', label: '正弦波', icon: '~' },
  { id: 'square', label: '方波', icon: '■' },
  { id: 'sawtooth', label: '锯齿波', icon: '/' },
  { id: 'triangle', label: '三角波', icon: '△' }
];

const dataTypes = ['UInt16', 'Int16', 'Int32', 'Float32'];

// 计算属性
const isConnected = computed(() => state.writer.isConnected);
const tasks = computed(() => state.writer.tasks);
const pidControllers = computed(() => state.writer.pidControllers);
const logs = computed(() => state.writer.logs);

const pageStart = computed(() => currentPage.value * pageSize);
const totalPages = computed(() => Math.ceil(totalRegisters.value / pageSize));

// 生成网格数据
const gridData = computed(() => {
  const rows = [];
  for (let row = 0; row < 10; row++) {
    const cells = [];
    for (let col = 0; col < 10; col++) {
      const addr = pageStart.value + row * 10 + col;
      const task = tasks.value.find(t => t.address === addr);
      cells.push({
        address: addr,
        hasTask: !!task,
        task,
        isRunning: task?.isRunning,
        mode: task?.writeMode,
        value: task?.currentValue
      });
    }
    rows.push({ rowStart: pageStart.value + row * 10, cells });
  }
  return rows;
});

// 方法
async function handleConnect() {
  isConnecting.value = true;
  try {
    if (isConnected.value) {
      await api.writer.disconnect();
    } else {
      await api.writer.connect(host.value, port.value, unitId.value);
    }
  } catch (e) {
    alert('操作失败: ' + e.message);
  } finally {
    isConnecting.value = false;
  }
}

function handleCellClick(cell, event) {
  const addr = cell.address;
  
  if (event.ctrlKey || event.metaKey) {
    // Ctrl+点击: 多选
    if (selectedCells.value.has(addr)) {
      selectedCells.value.delete(addr);
    } else {
      selectedCells.value.add(addr);
    }
  } else if (event.shiftKey && lastSelectedCell.value !== null) {
    // Shift+点击: 范围选择
    const start = Math.min(lastSelectedCell.value, addr);
    const end = Math.max(lastSelectedCell.value, addr);
    for (let i = start; i <= end; i++) {
      selectedCells.value.add(i);
    }
  } else {
    // 普通点击
    selectedCells.value.clear();
    selectedCells.value.add(addr);
  }
  
  lastSelectedCell.value = addr;
}

function handleCellDoubleClick(cell) {
  // 双击打开编辑弹窗
  if (selectedCells.value.size === 0) {
    selectedCells.value.add(cell.address);
  }
  openTaskModal();
}

function openTaskModal() {
  if (selectedCells.value.size === 0) return;
  
  taskForm.addresses = [...selectedCells.value].sort((a, b) => a - b);
  
  // 如果只选了一个且有任务,载入任务配置
  if (selectedCells.value.size === 1) {
    const addr = [...selectedCells.value][0];
    const existingTask = tasks.value.find(t => t.address === addr);
    if (existingTask) {
      editingTask.value = existingTask;
      taskForm.dataType = existingTask.dataType;
      taskForm.writeMode = existingTask.writeMode;
      taskForm.value = existingTask.value;
      taskForm.interval = existingTask.interval;
      taskForm.min = existingTask.config.min;
      taskForm.max = existingTask.config.max;
      taskForm.step = existingTask.config.step;
      taskForm.period = existingTask.config.period;
    } else {
      editingTask.value = null;
      resetTaskForm();
    }
  } else {
    editingTask.value = null;
    resetTaskForm();
  }
  
  showTaskModal.value = true;
}

function resetTaskForm() {
  taskForm.dataType = 'UInt16';
  taskForm.writeMode = 'fixed';
  taskForm.value = 0;
  taskForm.interval = 1000;
  taskForm.min = 0;
  taskForm.max = 65535;
  taskForm.step = 1;
  taskForm.period = 1000;
}

async function saveTask() {
  try {
    const config = {
      dataType: taskForm.dataType,
      writeMode: taskForm.writeMode,
      value: taskForm.value,
      interval: taskForm.interval,
      min: taskForm.min,
      max: taskForm.max,
      step: taskForm.step,
      period: taskForm.period
    };
    
    if (editingTask.value) {
      // 更新现有任务
      await api.writer.updateTask(editingTask.value.id, config);
    } else if (taskForm.addresses.length === 1) {
      // 创建单个任务
      await api.writer.createTask({ ...config, address: taskForm.addresses[0] });
    } else {
      // 批量创建
      await api.writer.createBatchTasks(taskForm.addresses, config);
    }
    
    showTaskModal.value = false;
    selectedCells.value.clear();
    await refreshTasks();
  } catch (e) {
    alert('保存失败: ' + e.message);
  }
}

async function deleteSelectedTasks() {
  for (const addr of selectedCells.value) {
    const task = tasks.value.find(t => t.address === addr);
    if (task) {
      await api.writer.deleteTask(task.id);
    }
  }
  selectedCells.value.clear();
  await refreshTasks();
}

async function toggleTask(task) {
  if (task.isRunning) {
    await api.writer.stopTask(task.id);
  } else {
    await api.writer.startTask(task.id);
  }
}

async function deleteTask(task) {
  await api.writer.deleteTask(task.id);
  await refreshTasks();
}

async function startAllTasks() {
  await api.writer.startAllTasks();
}

async function stopAllTasks() {
  await api.writer.stopAllTasks();
}

// PID 控制器方法
function openPIDModal(controller = null) {
  if (controller) {
    editingPID.value = controller;
    pidForm.name = controller.name;
    pidForm.feedbackAddress = controller.feedbackAddress;
    pidForm.outputAddress = controller.outputAddress;
    pidForm.setpoint = controller.setpoint;
    pidForm.kp = controller.kp;
    pidForm.ki = controller.ki;
    pidForm.kd = controller.kd;
    pidForm.outputMin = controller.outputMin;
    pidForm.outputMax = controller.outputMax;
    pidForm.sampleTime = controller.sampleTime;
  } else {
    editingPID.value = null;
    pidForm.name = '';
    pidForm.feedbackAddress = 0;
    pidForm.outputAddress = 0;
    pidForm.setpoint = 0;
    pidForm.kp = 1.0;
    pidForm.ki = 0;
    pidForm.kd = 0;
    pidForm.outputMin = 0;
    pidForm.outputMax = 65535;
    pidForm.sampleTime = 100;
  }
  showPIDModal.value = true;
}

async function savePID() {
  try {
    const config = { ...pidForm };
    if (editingPID.value) {
      await api.writer.updatePIDController(editingPID.value.id, config);
    } else {
      await api.writer.createPIDController(config);
    }
    showPIDModal.value = false;
    await refreshPIDControllers();
  } catch (e) {
    alert('保存失败: ' + e.message);
  }
}

async function togglePID(controller) {
  if (controller.isRunning) {
    await api.writer.stopPIDController(controller.id);
  } else {
    await api.writer.startPIDController(controller.id);
  }
}

async function deletePID(controller) {
  await api.writer.deletePIDController(controller.id);
  await refreshPIDControllers();
}

async function refreshTasks() {
  const res = await api.writer.getTasks();
  state.writer.tasks = res.data.tasks || [];
}

async function refreshPIDControllers() {
  const res = await api.writer.getPIDControllers();
  state.writer.pidControllers = res.data.controllers || [];
}

function getModeIcon(mode) {
  return writeModes.find(m => m.id === mode)?.icon || '●';
}

function prevPage() {
  if (currentPage.value > 0) currentPage.value--;
}

function nextPage() {
  if (currentPage.value < totalPages.value - 1) currentPage.value++;
}

onMounted(async () => {
  try {
    const statusRes = await api.writer.getStatus();
    Object.assign(state.writer, statusRes.data);
    await refreshTasks();
    await refreshPIDControllers();
  } catch (e) {
    console.error('初始化失败:', e);
  }
});
</script>

<template>
  <div class="glass-panel modbus-writer">
    <!-- 头部 -->
    <div class="header">
      <h2>🖊️ Modbus 写入模拟器</h2>
      <div class="connection-status" :class="{ connected: isConnected }">
        {{ isConnected ? '已连接' : '未连接' }}
      </div>
    </div>

    <!-- 连接设置 -->
    <div class="control-row">
      <div class="section connection-section">
        <h3>📡 连接设置</h3>
        <div class="form-row">
          <div class="input-group">
            <label>IP 地址</label>
            <input v-model="host" :disabled="isConnected" placeholder="127.0.0.1">
          </div>
          <div class="input-group">
            <label>端口</label>
            <input v-model.number="port" type="number" :disabled="isConnected" style="width: 80px">
          </div>
          <div class="input-group">
            <label>站号</label>
            <input v-model.number="unitId" type="number" :disabled="isConnected" style="width: 60px">
          </div>
          <button 
            class="btn" 
            :class="{ 'btn-danger': isConnected, 'btn-success': !isConnected }"
            @click="handleConnect"
            :disabled="isConnecting"
          >
            {{ isConnecting ? '处理中...' : (isConnected ? '🔌 断开' : '🔗 连接') }}
          </button>
        </div>
      </div>

      <div class="section actions-section">
        <h3>⚡ 快捷操作</h3>
        <div class="btn-group">
          <button class="btn btn-success" @click="startAllTasks" :disabled="!isConnected">
            ▶️ 全部启动
          </button>
          <button class="btn btn-danger" @click="stopAllTasks" :disabled="!isConnected">
            ⏹️ 全部停止
          </button>
          <button class="btn" @click="openTaskModal" :disabled="selectedCells.size === 0">
            ➕ 配置选中
          </button>
          <button class="btn btn-danger" @click="deleteSelectedTasks" :disabled="selectedCells.size === 0">
            🗑️ 删除选中
          </button>
        </div>
      </div>
    </div>

    <!-- 寄存器网格 -->
    <div class="section grid-section">
      <div class="section-header">
        <h3>📊 寄存器地图 <span class="hint">(点击选择, Ctrl多选, Shift范围选, 双击配置)</span></h3>
        <div class="pagination">
          <button class="btn-sm" @click="prevPage" :disabled="currentPage === 0">◀</button>
          <span>{{ currentPage + 1 }} / {{ totalPages }}</span>
          <button class="btn-sm" @click="nextPage" :disabled="currentPage >= totalPages - 1">▶</button>
        </div>
      </div>
      
      <div class="register-grid">
        <div class="grid-header">
          <div class="header-cell corner"></div>
          <div class="header-cell" v-for="col in 10" :key="col">+{{ col - 1 }}</div>
        </div>
        <div class="grid-row" v-for="row in gridData" :key="row.rowStart">
          <div class="row-label">{{ row.rowStart }}</div>
          <div 
            v-for="cell in row.cells" 
            :key="cell.address"
            class="grid-cell"
            :class="{ 
              selected: selectedCells.has(cell.address),
              'has-task': cell.hasTask,
              running: cell.isRunning
            }"
            @click="handleCellClick(cell, $event)"
            @dblclick="handleCellDoubleClick(cell)"
          >
            <span v-if="cell.hasTask" class="mode-icon">{{ getModeIcon(cell.mode) }}</span>
            <span v-if="cell.hasTask" class="cell-value">{{ typeof cell.value === 'number' ? cell.value.toFixed(0) : '' }}</span>
          </div>
        </div>
      </div>
      
      <div class="legend">
        <span v-for="mode in writeModes" :key="mode.id" class="legend-item">
          <span class="legend-icon">{{ mode.icon }}</span> {{ mode.label }}
        </span>
      </div>
    </div>

    <!-- 任务列表 -->
    <div class="section tasks-section">
      <h3>📋 活动任务 ({{ tasks.length }})</h3>
      <div class="table-container">
        <table v-if="tasks.length > 0">
          <thead>
            <tr>
              <th>地址</th>
              <th>类型</th>
              <th>模式</th>
              <th>当前值</th>
              <th>间隔</th>
              <th>状态</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="task in tasks" :key="task.id">
              <td>{{ task.address }}</td>
              <td>{{ task.dataType }}</td>
              <td>
                <span class="mode-badge">{{ getModeIcon(task.writeMode) }} {{ writeModes.find(m => m.id === task.writeMode)?.label }}</span>
              </td>
              <td class="val-current">{{ typeof task.currentValue === 'number' ? task.currentValue.toFixed(2) : '-' }}</td>
              <td>{{ task.interval }}ms</td>
              <td>
                <span class="status-badge" :class="task.isRunning ? 'running' : 'stopped'">
                  {{ task.isRunning ? '运行中' : '已停止' }}
                </span>
              </td>
              <td>
                <button class="btn-sm" @click="toggleTask(task)">
                  {{ task.isRunning ? '⏸' : '▶' }}
                </button>
                <button class="btn-sm btn-danger" @click="deleteTask(task)">🗑</button>
              </td>
            </tr>
          </tbody>
        </table>
        <div v-else class="empty-state">暂无任务，请在寄存器地图中双击添加</div>
      </div>
    </div>

    <!-- PID 控制器 -->
    <div class="section pid-section">
      <div class="section-header">
        <h3>🎛️ PID 控制器 ({{ pidControllers.length }})</h3>
        <button class="btn" @click="openPIDModal()">➕ 新建控制器</button>
      </div>
      <div class="table-container">
        <table v-if="pidControllers.length > 0">
          <thead>
            <tr>
              <th>名称</th>
              <th>SP</th>
              <th>PV地址</th>
              <th>CV地址</th>
              <th>Kp</th>
              <th>Ki</th>
              <th>Kd</th>
              <th>输出</th>
              <th>状态</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="pid in pidControllers" :key="pid.id">
              <td>{{ pid.name }}</td>
              <td>{{ pid.setpoint }}</td>
              <td>{{ pid.feedbackAddress }}</td>
              <td>{{ pid.outputAddress }}</td>
              <td>{{ pid.kp }}</td>
              <td>{{ pid.ki }}</td>
              <td>{{ pid.kd }}</td>
              <td class="val-current">{{ typeof pid.lastOutput === 'number' ? pid.lastOutput.toFixed(2) : '-' }}</td>
              <td>
                <span class="status-badge" :class="pid.isRunning ? 'running' : 'stopped'">
                  {{ pid.isRunning ? '运行中' : '已停止' }}
                </span>
              </td>
              <td>
                <button class="btn-sm" @click="openPIDModal(pid)">⚙</button>
                <button class="btn-sm" @click="togglePID(pid)">
                  {{ pid.isRunning ? '⏸' : '▶' }}
                </button>
                <button class="btn-sm btn-danger" @click="deletePID(pid)">🗑</button>
              </td>
            </tr>
          </tbody>
        </table>
        <div v-else class="empty-state">暂无 PID 控制器</div>
      </div>
    </div>

    <!-- 任务配置弹窗 -->
    <div v-if="showTaskModal" class="modal-overlay" @click.self="showTaskModal = false">
      <div class="modal">
        <h3>{{ editingTask ? '编辑任务' : '配置写入任务' }}</h3>
        <div class="modal-body">
          <div class="form-group">
            <label>地址</label>
            <div class="address-display">
              {{ taskForm.addresses.length === 1 ? taskForm.addresses[0] : `${taskForm.addresses[0]} - ${taskForm.addresses[taskForm.addresses.length - 1]} (${taskForm.addresses.length}个)` }}
            </div>
          </div>
          
          <div class="form-group">
            <label>数据类型</label>
            <select v-model="taskForm.dataType">
              <option v-for="dt in dataTypes" :key="dt" :value="dt">{{ dt }}</option>
            </select>
          </div>
          
          <div class="form-group">
            <label>写入模式</label>
            <select v-model="taskForm.writeMode">
              <option v-for="mode in writeModes" :key="mode.id" :value="mode.id">
                {{ mode.icon }} {{ mode.label }}
              </option>
            </select>
          </div>
          
          <div class="form-group" v-if="taskForm.writeMode === 'fixed'">
            <label>固定值</label>
            <input v-model.number="taskForm.value" type="number">
          </div>
          
          <div class="form-row" v-if="['increment', 'decrement'].includes(taskForm.writeMode)">
            <div class="form-group">
              <label>初始值</label>
              <input v-model.number="taskForm.value" type="number">
            </div>
            <div class="form-group">
              <label>步长</label>
              <input v-model.number="taskForm.step" type="number">
            </div>
          </div>
          
          <div class="form-row" v-if="['increment', 'decrement', 'random', 'sine', 'square', 'sawtooth', 'triangle'].includes(taskForm.writeMode)">
            <div class="form-group">
              <label>最小值</label>
              <input v-model.number="taskForm.min" type="number">
            </div>
            <div class="form-group">
              <label>最大值</label>
              <input v-model.number="taskForm.max" type="number">
            </div>
          </div>
          
          <div class="form-group" v-if="['sine', 'square', 'sawtooth', 'triangle'].includes(taskForm.writeMode)">
            <label>周期 (ms)</label>
            <input v-model.number="taskForm.period" type="number" min="100">
          </div>
          
          <div class="form-group">
            <label>写入间隔 (ms)</label>
            <input v-model.number="taskForm.interval" type="number" min="10">
          </div>
        </div>
        <div class="modal-footer">
          <button class="btn" @click="showTaskModal = false">取消</button>
          <button class="btn btn-success" @click="saveTask">保存</button>
        </div>
      </div>
    </div>

    <!-- PID 配置弹窗 -->
    <div v-if="showPIDModal" class="modal-overlay" @click.self="showPIDModal = false">
      <div class="modal">
        <h3>{{ editingPID ? '编辑 PID 控制器' : '新建 PID 控制器' }}</h3>
        <div class="modal-body">
          <div class="form-group">
            <label>名称</label>
            <input v-model="pidForm.name" placeholder="如: 温度PID">
          </div>
          
          <div class="form-row">
            <div class="form-group">
              <label>反馈地址 (PV)</label>
              <input v-model.number="pidForm.feedbackAddress" type="number" min="0">
            </div>
            <div class="form-group">
              <label>输出地址 (CV)</label>
              <input v-model.number="pidForm.outputAddress" type="number" min="0">
            </div>
          </div>
          
          <div class="form-group">
            <label>设定值 (SP)</label>
            <input v-model.number="pidForm.setpoint" type="number">
          </div>
          
          <div class="form-row">
            <div class="form-group">
              <label>Kp (比例)</label>
              <input v-model.number="pidForm.kp" type="number" step="0.1">
            </div>
            <div class="form-group">
              <label>Ki (积分)</label>
              <input v-model.number="pidForm.ki" type="number" step="0.1">
            </div>
            <div class="form-group">
              <label>Kd (微分)</label>
              <input v-model.number="pidForm.kd" type="number" step="0.1">
            </div>
          </div>
          
          <div class="form-row">
            <div class="form-group">
              <label>输出下限</label>
              <input v-model.number="pidForm.outputMin" type="number">
            </div>
            <div class="form-group">
              <label>输出上限</label>
              <input v-model.number="pidForm.outputMax" type="number">
            </div>
          </div>
          
          <div class="form-group">
            <label>采样周期 (ms)</label>
            <input v-model.number="pidForm.sampleTime" type="number" min="10">
          </div>
        </div>
        <div class="modal-footer">
          <button class="btn" @click="showPIDModal = false">取消</button>
          <button class="btn btn-success" @click="savePID">保存</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.modbus-writer {
  margin-bottom: 2rem;
}

.header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 1.5rem;
}

.header h2 {
  font-size: 1.5rem;
  background: linear-gradient(to right, #f472b6, #a78bfa);
  -webkit-background-clip: text;
  background-clip: text;
  -webkit-text-fill-color: transparent;
  color: transparent;
}

.connection-status {
  padding: 0.5rem 1rem;
  border-radius: 2rem;
  font-size: 0.875rem;
  font-weight: 600;
  background: rgba(239, 68, 68, 0.2);
  color: #f87171;
}

.connection-status.connected {
  background: rgba(52, 211, 153, 0.2);
  color: #34d399;
}

.control-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 1rem;
  margin-bottom: 1rem;
}

.section {
  background: rgba(255,255,255,0.03);
  padding: 1rem;
  border-radius: 0.5rem;
  margin-bottom: 1rem;
}

.section h3 {
  font-size: 1rem;
  margin-bottom: 1rem;
  color: var(--text-secondary);
}

.section-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 1rem;
}

.section-header h3 {
  margin-bottom: 0;
}

.hint {
  font-size: 0.75rem;
  color: var(--text-secondary);
  font-weight: normal;
}

.form-row {
  display: flex;
  gap: 0.75rem;
  align-items: flex-end;
  flex-wrap: wrap;
}

.input-group {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
}

.input-group label {
  font-size: 0.75rem;
  color: var(--text-secondary);
}

.btn-group {
  display: flex;
  gap: 0.5rem;
  flex-wrap: wrap;
}

/* 寄存器网格 */
.register-grid {
  overflow-x: auto;
}

.grid-header {
  display: flex;
  gap: 2px;
  margin-bottom: 2px;
}

.header-cell {
  width: 60px;
  height: 28px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(56, 189, 248, 0.2);
  color: #38bdf8;
  font-size: 0.75rem;
  font-weight: 600;
  border-radius: 4px;
}

.header-cell.corner {
  background: transparent;
}

.grid-row {
  display: flex;
  gap: 2px;
  margin-bottom: 2px;
}

.row-label {
  width: 60px;
  height: 48px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(56, 189, 248, 0.2);
  color: #38bdf8;
  font-size: 0.75rem;
  font-weight: 600;
  border-radius: 4px;
}

.grid-cell {
  width: 60px;
  height: 48px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  background: rgba(255,255,255,0.05);
  border: 1px solid transparent;
  border-radius: 4px;
  cursor: pointer;
  transition: all 0.15s;
  font-size: 0.75rem;
}

.grid-cell:hover {
  background: rgba(255,255,255,0.1);
  border-color: rgba(56, 189, 248, 0.3);
}

.grid-cell.selected {
  border-color: #38bdf8;
  background: rgba(56, 189, 248, 0.2);
}

.grid-cell.has-task {
  background: rgba(167, 139, 250, 0.2);
  border-color: rgba(167, 139, 250, 0.4);
}

.grid-cell.has-task.running {
  background: rgba(52, 211, 153, 0.2);
  border-color: rgba(52, 211, 153, 0.5);
  animation: pulse 1.5s infinite;
}

@keyframes pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.7; }
}

.mode-icon {
  font-size: 0.875rem;
  color: #a78bfa;
}

.grid-cell.running .mode-icon {
  color: #34d399;
}

.cell-value {
  font-size: 0.625rem;
  color: var(--text-secondary);
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
}

.pagination {
  display: flex;
  align-items: center;
  gap: 0.75rem;
}

.legend {
  display: flex;
  gap: 1rem;
  flex-wrap: wrap;
  margin-top: 1rem;
  padding-top: 0.75rem;
  border-top: 1px solid var(--border-color);
}

.legend-item {
  display: flex;
  align-items: center;
  gap: 0.25rem;
  font-size: 0.75rem;
  color: var(--text-secondary);
}

.legend-icon {
  color: #a78bfa;
}

/* 表格 */
.table-container {
  max-height: 300px;
  overflow-y: auto;
}

table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.875rem;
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

.mode-badge {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  padding: 0.25rem 0.5rem;
  background: rgba(167, 139, 250, 0.2);
  border-radius: 0.25rem;
  color: #a78bfa;
  font-size: 0.75rem;
}

.status-badge {
  padding: 0.25rem 0.5rem;
  border-radius: 0.25rem;
  font-size: 0.75rem;
  font-weight: 600;
}

.status-badge.running {
  background: rgba(52, 211, 153, 0.2);
  color: #34d399;
}

.status-badge.stopped {
  background: rgba(100, 116, 139, 0.2);
  color: #94a3b8;
}

.val-current {
  color: #10b981;
  font-weight: 600;
  font-family: monospace;
}

.empty-state {
  text-align: center;
  color: var(--text-secondary);
  padding: 2rem;
}

.btn-sm {
  padding: 0.25rem 0.5rem;
  font-size: 0.75rem;
  background: rgba(56, 189, 248, 0.2);
  border: 1px solid rgba(56, 189, 248, 0.4);
  border-radius: 0.25rem;
  color: #38bdf8;
  cursor: pointer;
  margin-right: 0.25rem;
}

.btn-sm:hover {
  background: rgba(56, 189, 248, 0.3);
}

.btn-sm.btn-danger {
  background: rgba(239, 68, 68, 0.2);
  border-color: rgba(239, 68, 68, 0.4);
  color: #f87171;
}

.btn-sm:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

/* 弹窗 */
.modal-overlay {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: rgba(0,0,0,0.7);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1000;
}

.modal {
  background: #1e293b;
  border-radius: 1rem;
  padding: 1.5rem;
  width: 90%;
  max-width: 500px;
  max-height: 90vh;
  overflow-y: auto;
  border: 1px solid var(--border-color);
}

.modal h3 {
  margin-bottom: 1.5rem;
  color: var(--text-primary);
}

.modal-body {
  margin-bottom: 1.5rem;
}

.modal-footer {
  display: flex;
  justify-content: flex-end;
  gap: 0.75rem;
}

.form-group {
  margin-bottom: 1rem;
}

.form-group label {
  display: block;
  margin-bottom: 0.25rem;
  font-size: 0.875rem;
  color: var(--text-secondary);
}

.form-group input,
.form-group select {
  width: 100%;
}

.address-display {
  padding: 0.6rem;
  background: rgba(0,0,0,0.3);
  border-radius: 0.5rem;
  color: #38bdf8;
  font-family: monospace;
}

@media (max-width: 768px) {
  .control-row {
    grid-template-columns: 1fr;
  }
  
  .grid-cell {
    width: 50px;
    height: 40px;
  }
  
  .header-cell, .row-label {
    width: 50px;
  }
}
</style>
