<script setup>
import { state, api } from '../services/api';
import { ref, computed, onMounted, onUnmounted, nextTick, watch } from 'vue';

const activeTab = ref('holding');
const serverPort = ref(502);
const bindAddress = ref('0.0.0.0');
const isStarting = ref(false);

// 网络接口列表
const networkInterfaces = ref([]);
const showAddIPModal = ref(false);
const newIP = ref('');
const newIPMask = ref('255.255.255.0');
const selectedInterface = ref('');
const isAddingIP = ref(false);

// Loopback专用的IP输入
const loopbackNewIP = ref('');
const loopbackNewMask = ref('255.255.255.0');

// Loopback Adapter 状态
const loopbackStatus = ref({ exists: false, adapters: [] });
const isInstallingLoopback = ref(false);
const showInstallGuide = ref(false);
const installInstructions = ref([]);

// 寄存器查看范围
const viewStart = ref(0);
const viewCount = ref(50);
const registerData = ref([]);

// 写入表单
const writeAddress = ref(0);
const writeValue = ref(0);
const writeType = ref('UInt16');

const logContainer = ref(null);

const tabs = [
  { id: 'holding', label: 'Holding Registers' },
  { id: 'input', label: 'Input Registers' },
  { id: 'coils', label: 'Coils (DO)' },
  { id: 'discrete', label: 'Discrete Inputs (DI)' },
];

// 数据类型定义，包含范围限制
const dataTypeDefs = {
  UInt16: { min: 0, max: 65535, step: 1, desc: '0 ~ 65535' },
  Int16: { min: -32768, max: 32767, step: 1, desc: '-32768 ~ 32767' },
  Int32: { min: -2147483648, max: 2147483647, step: 1, desc: '-2,147,483,648 ~ 2,147,483,647 (占用2个寄存器)' },
  Float32: { min: -3.4e38, max: 3.4e38, step: 'any', desc: '浮点数 (占用2个寄存器)' },
};

const dataTypes = Object.keys(dataTypeDefs);

// 当前类型的范围信息
const currentTypeDef = computed(() => dataTypeDefs[writeType.value] || dataTypeDefs.UInt16);

// 计算属性
const isRunning = computed(() => state.plc.isRunning);
const clientCount = computed(() => state.plc.clientCount);
const clients = computed(() => state.plc.clients);
const logs = computed(() => state.plc.logs);

// 转换函数
function toInt16(uint16) {
  return (uint16 << 16) >> 16;
}

function toInt32(high, low) {
  if (high === undefined || low === undefined) return 'N/A';
  const buf = new ArrayBuffer(4);
  const view = new DataView(buf);
  view.setUint16(0, high, false);  // Big Endian
  view.setUint16(2, low, false);
  return view.getInt32(0, false);
}

function toFloat32(high, low) {
  if (high === undefined || low === undefined) return 'N/A';
  const buf = new ArrayBuffer(4);
  const view = new DataView(buf);
  view.setUint16(0, high, false);
  view.setUint16(2, low, false);
  return view.getFloat32(0, false).toFixed(4);
}

const sortedRegisters = computed(() => {
  const isBitType = activeTab.value === 'coils' || activeTab.value === 'discrete';
  
  return registerData.value.map((val, idx) => {
    const addr = viewStart.value + idx;
    
    if (isBitType) {
      return {
        address: addr,
        value: val ? 1 : 0,
        bool: val ? 'ON' : 'OFF'
      };
    } else {
      const nextVal = registerData.value[idx + 1];
      return {
        address: addr,
        value: val,
        hex: '0x' + (val || 0).toString(16).toUpperCase().padStart(4, '0'),
        bin: (val || 0).toString(2).padStart(16, '0'),
        int16: toInt16(val),
        int32: toInt32(val, nextVal),
        float32: toFloat32(val, nextVal)
      };
    }
  });
});

const isBitType = computed(() => activeTab.value === 'coils' || activeTab.value === 'discrete');

// 方法
async function toggleServer() {
  isStarting.value = true;
  try {
    if (isRunning.value) {
      await api.plc.stop();
    } else {
      await api.plc.start(serverPort.value, bindAddress.value);
    }
  } catch (e) {
    alert('操作失败: ' + e.message);
  } finally {
    isStarting.value = false;
  }
}

// 加载网络接口列表
async function loadNetworkInterfaces() {
  try {
    const res = await api.network.getInterfaces();
    networkInterfaces.value = res.data.interfaces || [];
    // 默认选择第一个非127.0.0.1的接口
    if (networkInterfaces.value.length > 0 && !selectedInterface.value) {
      const first = networkInterfaces.value.find(i => i.address !== '127.0.0.1');
      selectedInterface.value = first ? first.name : networkInterfaces.value[0].name;
    }
  } catch (e) {
    console.error('加载网络接口失败:', e);
  }
}

// 添加虚拟IP
async function addVirtualIP() {
  if (!newIP.value || !selectedInterface.value) {
    alert('请输入IP地址并选择网络接口');
    return;
  }
  
  isAddingIP.value = true;
  try {
    const res = await api.network.addIP(selectedInterface.value, newIP.value, newIPMask.value);
    alert(res.data.message || '添加请求已发送，请在UAC弹窗中确认');
    showAddIPModal.value = false;
    newIP.value = '';  // 清空输入
    // 等待一下再刷新接口列表
    setTimeout(() => loadNetworkInterfaces(), 2000);
  } catch (e) {
    alert('添加失败: ' + (e.response?.data?.error || e.message));
  } finally {
    isAddingIP.value = false;
  }
}

// 打开添加IP对话框
async function openAddIPModal() {
  // 先检查Loopback网卡状态
  await checkLoopbackStatus();
  // 刷新网络接口列表
  await loadNetworkInterfaces();
  
  // 如果有Loopback网卡，优先选择它
  const loopbackIface = networkInterfaces.value.find(i => 
    i.name.toLowerCase().includes('loopback') || 
    i.name.toLowerCase().includes('km-test')
  );
  
  if (loopbackIface) {
    selectedInterface.value = loopbackIface.name;
  } else {
    // 否则选择第一个非回环、非0.0.0.0的接口
    const availableInterfaces = networkInterfaces.value.filter(i => 
      i.address !== '0.0.0.0' && i.address !== '127.0.0.1'
    );
    if (availableInterfaces.length > 0) {
      selectedInterface.value = availableInterfaces[0].name;
    }
  }
  
  // 打开对话框
  showAddIPModal.value = true;
}

// 计算可用的网络接口列表（用于对话框）
const availableNetworkInterfaces = computed(() => {
  return networkInterfaces.value.filter(i => i.address !== '0.0.0.0');
});

// 检测Loopback网卡状态
async function checkLoopbackStatus() {
  try {
    const res = await api.network.getLoopbackStatus();
    loopbackStatus.value = res.data;
  } catch (e) {
    console.error('检测Loopback状态失败:', e);
    loopbackStatus.value = { exists: false, adapters: [] };
  }
}

// 安装Loopback网卡
async function installLoopback() {
  isInstallingLoopback.value = true;
  try {
    const res = await api.network.installLoopback();
    if (res.data.manualRequired) {
      // 需要手动安装
      installInstructions.value = res.data.instructions;
      showInstallGuide.value = true;
    } else {
      alert(res.data.message || '安装请求已发送，请在UAC弹窗中确认');
      // 等待一下再刷新状态
      setTimeout(async () => {
        await checkLoopbackStatus();
        await loadNetworkInterfaces();
      }, 3000);
    }
  } catch (e) {
    alert('安装失败: ' + (e.response?.data?.error || e.message));
  } finally {
    isInstallingLoopback.value = false;
  }
}

// 在Loopback网卡上添加任意IP
async function addLoopbackIP() {
  if (!loopbackNewIP.value) {
    alert('请输入IP地址');
    return;
  }
  
  isAddingIP.value = true;
  try {
    const res = await api.network.addLoopbackIP(loopbackNewIP.value, loopbackNewMask.value);
    alert(res.data.message || '添加请求已发送，请在UAC弹窗中确认');
    showAddIPModal.value = false;
    loopbackNewIP.value = '';  // 清空输入
    // 等待一下再刷新接口列表
    setTimeout(() => loadNetworkInterfaces(), 2000);
  } catch (e) {
    alert('添加失败: ' + (e.response?.data?.error || e.message));
  } finally {
    isAddingIP.value = false;
  }
}

async function loadRegisters() {
  try {
    const res = await api.plc.getRegisters(activeTab.value, viewStart.value, viewCount.value);
    registerData.value = res.data.data;
  } catch (e) {
    console.error('加载寄存器失败:', e);
  }
}

async function writeData() {
  try {
    await api.plc.write(activeTab.value, writeAddress.value, writeValue.value, writeType.value);
    loadRegisters(); // 刷新显示
  } catch (e) {
    alert('写入失败: ' + e.message);
  }
}

async function toggleBit(address, currentValue) {
  try {
    await api.plc.write(activeTab.value, address, !currentValue, 'UInt16');
    loadRegisters();
  } catch (e) {
    alert('切换失败: ' + e.message);
  }
}

// 监听寄存器更新
state.plc.onUpdate = () => {
  loadRegisters();
};

// 自动滚动日志
function scrollLogs() {
  nextTick(() => {
    if (logContainer.value) {
      logContainer.value.scrollTop = 0;
    }
  });
}

onMounted(() => {
  loadRegisters();
  loadNetworkInterfaces();
  // 获取初始状态
  api.plc.getStatus().then(res => {
    state.plc.isRunning = res.data.isRunning;
    state.plc.port = res.data.port;
    state.plc.bindAddress = res.data.bindAddress || '0.0.0.0';
    state.plc.clientCount = res.data.clientCount;
    state.plc.clients = res.data.clients || [];
    // 同步本地状态
    if (res.data.isRunning) {
      serverPort.value = res.data.port;
      bindAddress.value = res.data.bindAddress || '0.0.0.0';
    }
  });
});

onUnmounted(() => {
  // 清理数据更新回调，防止组件卸载后继续执行
  state.plc.onUpdate = null;
});
</script>

<template>
  <div class="glass-panel plc-simulator">
    <div class="header">
      <h2>🖥️ PLC 模拟器 (从站)</h2>
      <div class="server-controls">
        <div class="input-group">
          <label>绑定IP</label>
          <select v-model="bindAddress" :disabled="isRunning" style="width: 160px">
            <option v-for="iface in networkInterfaces" :key="iface.address" :value="iface.address">
              {{ iface.address }} ({{ iface.name }})
            </option>
          </select>
        </div>
        <div class="input-group">
          <label>端口</label>
          <input 
            v-model.number="serverPort" 
            type="number" 
            :disabled="isRunning"
            style="width: 80px"
          >
        </div>
        <button 
          class="btn" 
          :class="{ 'btn-danger': isRunning, 'btn-success': !isRunning }"
          @click="toggleServer"
          :disabled="isStarting"
        >
          {{ isStarting ? '处理中...' : (isRunning ? '🛑 停止' : '▶️ 启动') }}
        </button>
        <button 
          class="btn btn-secondary" 
          @click="openAddIPModal"
          :disabled="isRunning"
          title="添加虚拟IP地址"
        >
          ➕ 添加IP
        </button>
        <button 
          class="btn btn-icon" 
          @click="loadNetworkInterfaces"
          title="刷新网络接口列表"
        >
          🔄
        </button>
      </div>
    </div>

    <!-- 状态栏 -->
    <div class="status-bar">
      <div class="status-item">
        <span class="label">服务状态</span>
        <span class="value" :class="{ running: isRunning, stopped: !isRunning }">
          {{ isRunning ? '运行中' : '已停止' }}
        </span>
      </div>
      <div class="status-item">
        <span class="label">绑定地址</span>
        <span class="value bind-addr">{{ state.plc.bindAddress }}</span>
      </div>
      <div class="status-item">
        <span class="label">监听端口</span>
        <span class="value">{{ state.plc.port }}</span>
      </div>
      <div class="status-item">
        <span class="label">连接数</span>
        <span class="value highlight">{{ clientCount }}</span>
      </div>
    </div>

    <!-- 已连接客户端 -->
    <div class="section clients-section" v-if="clients.length > 0">
      <h3>📡 已连接主站</h3>
      <div class="client-list">
        <div v-for="client in clients" :key="client.address" class="client-item">
          <span class="client-addr">{{ client.address }}</span>
          <span class="client-time">{{ new Date(client.connectedAt).toLocaleTimeString() }}</span>
        </div>
      </div>
    </div>

    <!-- 寄存器选项卡 -->
    <div class="tabs">
      <button 
        v-for="tab in tabs" 
        :key="tab.id"
        class="tab-btn"
        :class="{ active: activeTab === tab.id }"
        @click="activeTab = tab.id; loadRegisters()"
      >
        {{ tab.label }}
      </button>
    </div>

    <div class="grid-layout">
      <div class="left-col">
        <!-- 范围选择 -->
        <div class="section range-section">
          <h3>📖 查看范围</h3>
          <div class="form-row">
            <div class="input-group">
              <label>起始地址</label>
              <input v-model.number="viewStart" type="number" style="width: 80px">
            </div>
            <div class="input-group">
              <label>数量</label>
              <input v-model.number="viewCount" type="number" max="125" style="width: 80px">
            </div>
            <button class="btn" @click="loadRegisters">刷新</button>
          </div>
        </div>

        <!-- 写入控制 -->
        <div class="section write-section">
          <h3>✍️ 写入寄存器</h3>
          <div class="form-row">
            <div class="input-group">
              <label>地址</label>
              <input v-model.number="writeAddress" type="number" min="0" style="width: 80px">
            </div>
            <div class="input-group" v-if="!isBitType">
              <label>类型</label>
              <select v-model="writeType">
                <option v-for="t in dataTypes" :key="t" :value="t">{{ t }}</option>
              </select>
            </div>
            <div class="input-group">
              <label>值</label>
              <input 
                v-model.number="writeValue" 
                type="number"
                :step="isBitType ? 1 : currentTypeDef.step"
                :max="isBitType ? 1 : currentTypeDef.max"
                :min="isBitType ? 0 : currentTypeDef.min"
                style="width: 150px"
              >
            </div>
            <button class="btn" @click="writeData">写入</button>
          </div>
          <div class="type-hint" v-if="!isBitType">
            📝 {{ currentTypeDef.desc }}
          </div>
        </div>
      </div>

      <div class="right-col">
        <!-- 操作日志 -->
        <div class="section log-section">
          <h3>📜 操作日志</h3>
          <div class="log-container" ref="logContainer">
            <div v-for="(log, idx) in logs" :key="idx" class="log-item" :class="log.direction">
              <span class="time">[{{ new Date(log.timestamp).toLocaleTimeString() }}]</span>
              <span class="dir">{{ log.direction }}</span>
              <span class="msg">{{ log.message }}</span>
            </div>
            <div v-if="logs.length === 0" class="empty-log">暂无日志</div>
          </div>
        </div>
      </div>
    </div>

    <!-- 寄存器表格 -->
    <div class="section monitor-section">
      <h3>📊 寄存器列表 - {{ tabs.find(t => t.id === activeTab)?.label }}</h3>
      <div class="table-container">
        <!-- 位类型表格 (Coils / Discrete) -->
        <table v-if="isBitType">
          <thead>
            <tr>
              <th>地址</th>
              <th>值</th>
              <th>状态</th>
              <th v-if="activeTab === 'coils'">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="reg in sortedRegisters" :key="reg.address">
              <td>{{ reg.address }}</td>
              <td class="val-dec">{{ reg.value }}</td>
              <td :class="reg.value ? 'status-on' : 'status-off'">{{ reg.bool }}</td>
              <td v-if="activeTab === 'coils'">
                <button class="btn-sm" @click="toggleBit(reg.address, reg.value)">
                  {{ reg.value ? '关闭' : '打开' }}
                </button>
              </td>
            </tr>
            <tr v-if="sortedRegisters.length === 0">
              <td :colspan="activeTab === 'coils' ? 4 : 3" class="empty-table">暂无数据</td>
            </tr>
          </tbody>
        </table>
        
        <!-- 字类型表格 (Holding / Input) -->
        <table v-else>
          <thead>
            <tr>
              <th>地址</th>
              <th>UInt16</th>
              <th>Hex</th>
              <th>Int16</th>
              <th>Int32</th>
              <th>Float32</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="reg in sortedRegisters" :key="reg.address">
              <td>{{ reg.address }}</td>
              <td class="val-dec">{{ reg.value }}</td>
              <td class="val-hex">{{ reg.hex }}</td>
              <td class="val-int16">{{ reg.int16 }}</td>
              <td class="val-int32">{{ reg.int32 }}</td>
              <td class="val-float">{{ reg.float32 }}</td>
            </tr>
            <tr v-if="sortedRegisters.length === 0">
              <td colspan="6" class="empty-table">暂无数据</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- 虚拟IP配置对话框 -->
    <div class="modal-overlay" v-if="showAddIPModal" @click.self="showAddIPModal = false">
      <div class="modal-content modal-wide">
        <h3>🌐 虚拟网络配置</h3>
        
        <!-- Loopback网卡状态提示 -->
        <div class="loopback-status" :class="{ 'has-loopback': loopbackStatus.exists }">
          <div class="status-icon">{{ loopbackStatus.exists ? '✅' : '⚠️' }}</div>
          <div class="status-text">
            <strong>虚拟网卡状态:</strong>
            {{ loopbackStatus.exists ? '已安装 Loopback Adapter' : '未检测到虚拟网卡' }}
          </div>
          <button 
            v-if="!loopbackStatus.exists" 
            class="btn btn-primary btn-sm"
            @click="installLoopback"
            :disabled="isInstallingLoopback"
          >
            {{ isInstallingLoopback ? '安装中...' : '📦 安装虚拟网卡' }}
          </button>
        </div>

        <!-- 方式一：在Loopback上添加任意IP（推荐） -->
        <div class="add-ip-section" v-if="loopbackStatus.exists">
          <h4>🎯 添加任意IP（推荐）</h4>
          <p class="section-hint">在虚拟网卡上添加任意IP地址，不受物理网段限制</p>
          <div class="form-row">
            <div class="form-group flex-1">
              <label>IP地址</label>
              <input v-model="loopbackNewIP" type="text" placeholder="例如: 202.155.155.15">
            </div>
            <div class="form-group">
              <label>子网掩码</label>
              <input v-model="loopbackNewMask" type="text" placeholder="255.255.255.0" style="width: 150px;">
            </div>
            <div class="form-group">
              <label>&nbsp;</label>
              <button class="btn btn-success" @click="addLoopbackIP" :disabled="isAddingIP">
                {{ isAddingIP ? '处理中...' : '✅ 添加到虚拟网卡' }}
              </button>
            </div>
          </div>
        </div>

        <!-- 分隔线 -->
        <div class="divider" v-if="loopbackStatus.exists">
          <span>或者</span>
        </div>

        <!-- 方式二：在现有网卡上添加IP -->
        <div class="add-ip-section">
          <h4>📡 添加到现有网卡</h4>
          <p class="section-hint">在已有物理/虚拟网卡上添加IP，需与网卡网段匹配</p>
          <div class="form-row">
            <div class="form-group flex-1">
              <label>选择网卡</label>
              <select v-model="selectedInterface">
                <option v-for="iface in availableNetworkInterfaces" 
                        :key="iface.name" 
                        :value="iface.name">
                  {{ iface.name }} ({{ iface.address }})
                </option>
              </select>
            </div>
          </div>
          <div class="form-row">
            <div class="form-group flex-1">
              <label>IP地址</label>
              <input v-model="newIP" type="text" placeholder="例如: 192.168.1.100">
            </div>
            <div class="form-group">
              <label>子网掩码</label>
              <input v-model="newIPMask" type="text" placeholder="255.255.255.0" style="width: 150px;">
            </div>
            <div class="form-group">
              <label>&nbsp;</label>
              <button class="btn btn-primary" @click="addVirtualIP" :disabled="isAddingIP">
                {{ isAddingIP ? '处理中...' : '添加' }}
              </button>
            </div>
          </div>
        </div>

        <p class="modal-hint">
          🚨 添加IP需要管理员权限，操作后会弹出UAC提示
        </p>

        <div class="modal-actions">
          <button class="btn btn-secondary" @click="showAddIPModal = false">关闭</button>
        </div>
      </div>
    </div>

    <!-- 手动安装指南对话框 -->
    <div class="modal-overlay" v-if="showInstallGuide" @click.self="showInstallGuide = false">
      <div class="modal-content">
        <h3>📖 手动安装虚拟网卡</h3>
        <p>自动安装失败，请按以下步骤手动安装：</p>
        <ol class="install-steps">
          <li v-for="(step, index) in installInstructions" :key="index">{{ step }}</li>
        </ol>
        <div class="modal-actions">
          <button class="btn btn-primary" @click="showInstallGuide = false; loadNetworkInterfaces()">
            我已完成安装
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.plc-simulator {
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
  background: linear-gradient(to right, #34d399, #10b981);
  -webkit-background-clip: text;
  background-clip: text;
  -webkit-text-fill-color: transparent;
  color: transparent;
}

.server-controls {
  display: flex;
  gap: 1rem;
  align-items: flex-end;
}

.status-bar {
  display: flex;
  gap: 2rem;
  padding: 1rem;
  background: rgba(255,255,255,0.03);
  border-radius: 0.5rem;
  margin-bottom: 1.5rem;
}

.status-item {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
}

.status-item .label {
  font-size: 0.75rem;
  color: var(--text-secondary);
  text-transform: uppercase;
}

.status-item .value {
  font-size: 1.1rem;
  font-weight: 600;
}

.status-item .value.running {
  color: #34d399;
}

.status-item .value.stopped {
  color: var(--danger-color);
}

.status-item .value.highlight {
  color: #38bdf8;
}

.tabs {
  display: flex;
  gap: 0.5rem;
  background: rgba(0,0,0,0.2);
  padding: 0.25rem;
  border-radius: 0.5rem;
  margin-bottom: 1.5rem;
}

.tab-btn {
  background: transparent;
  border: none;
  color: var(--text-secondary);
  padding: 0.5rem 1rem;
  border-radius: 0.25rem;
  cursor: pointer;
  transition: all 0.2s;
}

.tab-btn.active {
  background: #10b981;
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

.input-group {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
}

.input-group label {
  font-size: 0.75rem;
  color: var(--text-secondary);
}

.btn-success {
  background: linear-gradient(135deg, #10b981, #34d399) !important;
}

.btn-danger {
  background: linear-gradient(135deg, #ef4444, #f87171) !important;
}

.client-list {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}

.client-item {
  background: rgba(56, 189, 248, 0.1);
  padding: 0.5rem 0.75rem;
  border-radius: 0.25rem;
  border: 1px solid rgba(56, 189, 248, 0.3);
  display: flex;
  gap: 1rem;
  align-items: center;
}

.client-addr {
  color: #38bdf8;
  font-family: monospace;
}

.client-time {
  font-size: 0.75rem;
  color: var(--text-secondary);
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

.val-dec { color: #10b981; font-weight: 600; }
.val-hex { color: #a5b4fc; font-family: monospace; }
.val-int16 { color: #c084fc; }
.val-int32 { color: #f472b6; font-weight: 600; }
.val-float { color: #34d399; }

.type-hint {
  margin-top: 0.5rem;
  font-size: 0.75rem;
  color: var(--text-secondary);
}

.status-on { color: #34d399; font-weight: 600; }
.status-off { color: var(--text-secondary); }

.btn-sm {
  padding: 0.25rem 0.5rem;
  font-size: 0.75rem;
  background: rgba(56, 189, 248, 0.2);
  border: 1px solid rgba(56, 189, 248, 0.4);
  border-radius: 0.25rem;
  color: #38bdf8;
  cursor: pointer;
}

.btn-sm:hover {
  background: rgba(56, 189, 248, 0.3);
}

.empty-table {
  text-align: center;
  color: var(--text-secondary);
  padding: 2rem;
}

.log-container {
  max-height: 150px;
  overflow-y: auto;
  font-family: monospace;
  font-size: 0.8rem;
}

.log-item {
  padding: 0.25rem 0.5rem;
  border-bottom: 1px solid rgba(255,255,255,0.05);
  display: flex;
  gap: 0.5rem;
}

.log-item .time { color: var(--text-secondary); }
.log-item .dir { min-width: 60px; }
.log-item.RX .dir { color: #60a5fa; }
.log-item.WRITE .dir { color: #34d399; }
.log-item.CONN .dir { color: #fbbf24; }
.log-item.DISCONN .dir { color: #f87171; }
.log-item.SERVER .dir { color: #a78bfa; }

.empty-log {
  text-align: center;
  color: var(--text-secondary);
  padding: 1rem;
}

.grid-layout {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 1.5rem;
}

@media (max-width: 768px) {
  .grid-layout {
    grid-template-columns: 1fr;
  }
  
  .status-bar {
    flex-wrap: wrap;
  }
}

/* 绑定地址样式 */
.bind-addr {
  color: #f59e0b;
  font-family: monospace;
}

/* 按钮样式 */
.btn-secondary {
  background: linear-gradient(135deg, #475569, #64748b) !important;
}

.btn-icon {
  padding: 0.5rem;
  min-width: auto;
  background: rgba(255,255,255,0.1);
  border: 1px solid rgba(255,255,255,0.2);
}

.btn-icon:hover {
  background: rgba(255,255,255,0.2);
}

/* 模态框样式 */
.modal-overlay {
  position: fixed;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  background: rgba(0, 0, 0, 0.7);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1000;
}

.modal-content {
  background: linear-gradient(135deg, #1e293b, #0f172a);
  border: 1px solid rgba(255,255,255,0.1);
  border-radius: 1rem;
  padding: 2rem;
  min-width: 400px;
  max-width: 90vw;
}

.modal-content h3 {
  margin-bottom: 1rem;
  color: #34d399;
}

.modal-hint {
  background: rgba(245, 158, 11, 0.1);
  border: 1px solid rgba(245, 158, 11, 0.3);
  border-radius: 0.5rem;
  padding: 0.75rem;
  margin-bottom: 1.5rem;
  font-size: 0.9rem;
  color: #fbbf24;
}

.form-group {
  margin-bottom: 1rem;
}

.form-group label {
  display: block;
  margin-bottom: 0.25rem;
  font-size: 0.85rem;
  color: var(--text-secondary);
}

.form-group input,
.form-group select {
  width: 100%;
  padding: 0.5rem;
  border-radius: 0.25rem;
  border: 1px solid var(--border-color);
  background: #1e293b;
  color: #e2e8f0;
}

.form-group select option {
  background: #1e293b;
  color: #e2e8f0;
  padding: 0.5rem;
}

.form-group select option:hover,
.form-group select option:checked {
  background: #3b82f6;
  color: white;
}

.modal-actions {
  display: flex;
  justify-content: flex-end;
  gap: 0.5rem;
  margin-top: 1.5rem;
}

/* Loopback状态样式 */
.loopback-status {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 1rem;
  background: rgba(239, 68, 68, 0.1);
  border: 1px solid rgba(239, 68, 68, 0.3);
  border-radius: 0.5rem;
  margin-bottom: 1.5rem;
}

.loopback-status.has-loopback {
  background: rgba(34, 197, 94, 0.1);
  border-color: rgba(34, 197, 94, 0.3);
}

.loopback-status .status-icon {
  font-size: 1.5rem;
}

.loopback-status .status-text {
  flex: 1;
}

/* 对话框宽度 */
.modal-wide {
  min-width: 600px;
  max-width: 800px;
}

/* 添加IP区域 */
.add-ip-section {
  background: rgba(255,255,255,0.03);
  border: 1px solid rgba(255,255,255,0.1);
  border-radius: 0.5rem;
  padding: 1rem;
  margin-bottom: 1rem;
}

.add-ip-section h4 {
  margin: 0 0 0.5rem 0;
  color: #60a5fa;
}

.section-hint {
  font-size: 0.85rem;
  color: var(--text-secondary);
  margin-bottom: 1rem;
}

/* 表单行布局 */
.form-row {
  display: flex;
  gap: 1rem;
  align-items: flex-end;
}

.form-group.flex-1 {
  flex: 1;
}

/* 分隔线 */
.divider {
  display: flex;
  align-items: center;
  margin: 1.5rem 0;
}

.divider::before,
.divider::after {
  content: '';
  flex: 1;
  height: 1px;
  background: rgba(255,255,255,0.1);
}

.divider span {
  padding: 0 1rem;
  color: var(--text-secondary);
  font-size: 0.85rem;
}

/* 安装步骤列表 */
.install-steps {
  background: rgba(255,255,255,0.05);
  border-radius: 0.5rem;
  padding: 1rem 1rem 1rem 2rem;
  margin: 1rem 0;
}

.install-steps li {
  margin-bottom: 0.5rem;
  line-height: 1.6;
}

/* 小按钮 */
.btn-sm {
  padding: 0.25rem 0.75rem;
  font-size: 0.85rem;
}
</style>
