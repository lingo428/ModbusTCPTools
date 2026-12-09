# 🛠️ ModbusTCP 工具箱

> 基于 Web 的 Modbus TCP 高级模拟与测试工具，集成主站通信、从站模拟、写入仿真和 PID 控制等功能。

![Node.js](https://img.shields.io/badge/Node.js-18+-339933?logo=node.js&logoColor=white)
![Vue.js](https://img.shields.io/badge/Vue.js-3.5-4FC08D?logo=vue.js&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-5.4-646CFF?logo=vite&logoColor=white)
![License](https://img.shields.io/badge/License-MIT-blue)

---

## ✨ 功能特性

### 🔌 主站模式 (Modbus Master)

- **TCP 连接管理** — 连接远程 Modbus 从站设备，支持自定义 Host / Port / Unit ID
- **周期性轮询** — 可配置轮询间隔（默认 200ms），支持多寄存器区同时读取
- **多类型寄存器读取** — 支持 Coils (0xxxx)、Discrete Inputs (1xxxx)、Holding Registers (4xxxx)、Input Registers (3xxxx)
- **多数据类型展示** — Hex、Bin、Int16、Float32 等多种格式同步显示
- **数据录制与回放** — 录制真实设备数据并支持场景回放，可配置循环/速度

### 🖥️ 从站模式 (PLC Simulator)

- **Modbus TCP Server** — 模拟真实 PLC 从站，监听标准 502 端口
- **四区寄存器** — 完整模拟 Coils、Discrete Inputs、Holding Registers、Input Registers（各 10000 个）
- **多数据类型写入** — 支持 UInt16、Int16、Float32、UInt32、Int32 等类型
- **客户端连接监控** — 实时显示连接的主站客户端信息
- **操作日志** — 记录并展示所有读写操作的详细日志
- **网络接口绑定** — 支持选择特定网卡 IP 绑定，可虚拟添加 Loopback 适配器

### 🖊️ 写入模拟 (Write Simulator)

- **独立连接管理** — 独立的 Modbus TCP 主站连接，不干扰主站模式
- **写入任务编排** — 创建多个写入任务，支持多种波形（常量、正弦波、方波、三角波、锯齿波、随机数）
- **批量任务管理** — 支持批量创建 / 启停 / 删除任务
- **PID 控制器** — 内置 PID 控制器，支持实时调节 Kp / Ki / Kd 参数
- **10ms 精度主循环** — 高精度主循环引擎，确保写入时序稳定

---

## 📁 项目结构

```
ModbusTCPTools/
├── backend/                    # 后端服务 (Node.js + Express)
│   ├── index.js                # 主入口 & API 路由
│   ├── modbusManager.js        # Modbus 主站管理 (连接/轮询/录制/回放)
│   ├── modbusUtils.js          # Modbus 协议工具函数
│   ├── plcSimulator.js         # PLC 从站模拟器 (Modbus TCP Server)
│   ├── writeTaskManager.js     # 写入任务管理 & PID 控制器
│   ├── iotdbManager.js         # IoTDB 数据存储接口
│   ├── validationMiddleware.js # 请求参数校验中间件
│   ├── .env                    # 环境变量配置
│   └── .env.example            # 配置示例文件
├── frontend/                   # 前端应用 (Vue 3 + Vite)
│   └── src/
│       ├── App.vue             # 应用主框架 & 页面导航
│       ├── components/
│       │   ├── Dashboard.vue       # 仪表盘 (连接状态总览)
│       │   ├── ControlPanel.vue    # 主站控制面板
│       │   ├── SimulationPanel.vue # 数据录制/回放面板
│       │   ├── PLCSimulator.vue    # PLC 模拟器界面
│       │   └── ModbusWriter.vue    # 写入模拟器界面
│       └── services/
│           └── api.js              # API 请求封装
├── scripts/                    # 辅助脚本
│   ├── add_loopback_ip.ps1     # 添加 Loopback IP
│   └── install_loopback.ps1    # 安装 Loopback 网卡
├── build.ps1                   # 构建 & 打包脚本
├── build_offline.ps1           # 离线构建脚本
├── ops.ps1                     # 运维管理脚本 (启停/重启/状态)
├── run_ops.bat                 # 运维脚本快捷入口
└── release/                    # 构建输出目录
```

---

## 🚀 快速开始

### 环境要求

- **Node.js** >= 18.x
- **npm** >= 8.x
- **Windows** 操作系统（部分脚本依赖 PowerShell）

### 1. 安装依赖

```powershell
# 安装后端依赖
cd backend
npm install

# 安装前端依赖
cd ../frontend
npm install
```

### 2. 配置环境变量

复制并编辑后端配置文件：

```powershell
cd backend
cp .env.example .env
```

可配置项：

| 变量名                | 默认值                              | 说明               |
| --------------------- | ----------------------------------- | ------------------ |
| `PORT`                | `3000`                              | 后端服务端口       |
| `IOTDB_URL`           | `http://127.0.0.1:18080/rest/v1`    | IoTDB REST API 地址 |
| `IOTDB_STORAGE_GROUP` | `root.modbus_simulation`            | IoTDB 存储组       |
| `PLC_DEFAULT_PORT`    | `502`                               | PLC 模拟器默认端口 |
| `REGISTER_SIZE`       | `10000`                             | 寄存器大小         |
| `CORS_ORIGIN`         | `*`                                 | 允许的跨域来源     |

### 3. 启动服务

**方式一：使用运维脚本（推荐）**

```powershell
# 双击 run_ops.bat 或在命令行执行
.\run_ops.bat
```

运维菜单提供以下选项：
1. 启动所有服务
2. 停止所有服务
3. 重启所有服务
4. 检查运行状态

**方式二：手动启动**

```powershell
# 启动后端 (端口 3000)
cd backend
npm start

# 新开终端，启动前端 (端口 5178)
cd frontend
npm run dev
```

### 4. 访问应用

打开浏览器访问：**http://localhost:5178**

---

## 📦 构建与部署

### 生产构建

```powershell
# 完整构建（含前端编译 + 打包）
.\build.ps1 -Version "1.0.0"

# 跳过前端编译（使用已构建的 dist）
.\build.ps1 -Version "1.0.0" -SkipFrontendBuild
```

### 离线构建

```powershell
.\build_offline.ps1
```

构建产物输出到 `release/` 目录，包含：
- `setup.bat` — 一键安装脚本
- `start.bat` — 一键启动脚本
- `stop.bat` — 一键停止脚本
- 完整的后端代码及依赖
- 编译后的前端静态资源

---

## 🔧 技术栈

| 层级   | 技术                       | 说明                              |
| ------ | -------------------------- | --------------------------------- |
| 前端   | Vue 3 + Composition API    | 响应式 UI 框架                    |
| 构建   | Vite 5                     | 极速开发服务器 & 构建工具         |
| 后端   | Express 5                  | Node.js Web 框架                  |
| 通信   | jsmodbus                   | Modbus TCP 协议库（主站 & 从站）  |
| 实时   | Socket.IO                  | WebSocket 实时数据推送            |
| 存储   | IoTDB (可选)               | 时序数据库，用于数据录制与回放    |
| HTTP   | Axios                      | HTTP 客户端                       |

---

## 📡 API 概览

### Modbus 主站

| 方法   | 路径                       | 说明                   |
| ------ | -------------------------- | ---------------------- |
| POST   | `/api/modbus/connect`      | 连接 Modbus 从站       |
| POST   | `/api/modbus/disconnect`   | 断开连接               |
| GET    | `/api/modbus/config`       | 获取轮询配置           |
| POST   | `/api/modbus/config`       | 更新轮询配置           |

### PLC 模拟器

| 方法   | 路径                       | 说明                   |
| ------ | -------------------------- | ---------------------- |
| POST   | `/api/plc/start`           | 启动 PLC 模拟器        |
| POST   | `/api/plc/stop`            | 停止 PLC 模拟器        |
| GET    | `/api/plc/logs`            | 获取操作日志           |

### 写入任务管理

| 方法   | 路径                         | 说明                   |
| ------ | ---------------------------- | ---------------------- |
| GET    | `/api/writer/status`         | 获取写入器状态         |
| POST   | `/api/writer/connect`        | 建立写入连接           |
| GET    | `/api/writer/tasks`          | 获取所有写入任务       |
| POST   | `/api/writer/task`           | 创建单个写入任务       |
| POST   | `/api/writer/tasks/batch`    | 批量创建写入任务       |
| DELETE | `/api/writer/task/:id`       | 删除写入任务           |

### 网络管理

| 方法   | 路径                              | 说明                                 |
| ------ | --------------------------------- | ------------------------------------ |
| GET    | `/api/network/interfaces`         | 获取本机网络接口                     |
| POST   | `/api/network/add-ip`             | 添加 IP 地址（仅限本机 localhost）   |
| GET    | `/api/network/loopback/status`    | Loopback 适配器状态                  |
| POST   | `/api/network/loopback/install`   | 安装 Loopback 适配器（仅限本机）     |

---

## 📄 许可证

本项目基于 [MIT](LICENSE) 许可证开源。
