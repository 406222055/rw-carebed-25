# 医养机构床位预约管理

`rw-carebed` 是一个医养机构床位预约管理的最小全栈 Web 示例项目，覆盖家属提交入住预约、床位预占、多角色审批、押金确认、撤回、驳回后重提、历史记录和统计同步。

## 目录结构

```text
rw-carebed/
  backend/
    server.js          后端 API 与静态文件服务
    schema.sql         数据库建表与初始化脚本
    data/
      seed.json        演示数据
      runtime.json     运行时数据，首次启动自动生成
  frontend/
    index.html         前端页面
    styles.css         页面样式
    app.js             前端交互逻辑
```

## 启动方式

```powershell
cd D:\project\rw-carebed
node .\backend\server.js
```

默认访问地址：

```text
http://127.0.0.1:4379
```

可以通过环境变量修改端口：

```powershell
$env:PORT=4320; node .\backend\server.js
```

## 主要功能

- 家属提交床位预约，提交后会预占空床。
- 接待员初审，护士长评估护理等级，财务确认押金。
- 支持预约人撤回、审核驳回、驳回后编辑材料并重提。
- 每次状态变化都会写入历史记录，附件也会保留在预约详情里。
- 首页统计会同步床位总数、可用床位、预占床位、已入住床位、待处理申请、押金金额和驳回数量。

## 角色说明

- 家属：新增预约、撤回待处理申请、重提被驳回申请。
- 接待员：初审通过或驳回。
- 护士长：确认护理等级或驳回。
- 财务：确认押金并完成入住，或驳回付款材料。
- 院长：查看统计和历史，不参与审批。

## 注意事项

- 项目不依赖外部 npm 包，使用 Node.js 内置模块即可运行。
- 演示数据保存在 `backend/data/runtime.json`，首次启动时从 `seed.json` 复制生成。
- 如需恢复初始数据，停止服务后删除 `backend/data/runtime.json`，再次启动即可。

---

## 附录 A：预约完整状态链路说明

本章节详细梳理一条预约从「家属提交」到「押金确认完成入住」的完整生命周期，包含状态流转、角色操作、床位联动、驳回重提、历史记录与统计更新等所有关键节点。

### A.1 状态枚举

#### 预约状态（reservations.status）

| 状态值 | 显示标签 | 含义 |
| --- | --- | --- |
| `submitted` | 待接待初审 | 家属刚提交，等待接待员审核材料 |
| `reception_approved` | 待护理评估 | 接待初审通过，等待护士长评估护理等级 |
| `nurse_approved` | 待押金确认 | 护理评估通过，等待财务确认押金到账 |
| `deposit_confirmed` | 已入住 | 押金确认完成，老人正式入住，流程闭环 |
| `rejected` | 已驳回 | 某一环节审核未通过，流程中断，可重提 |
| `withdrawn` | 已撤回 | 家属主动取消，流程终止，不可重提（需重新提交新预约） |

> `draft` 状态在表结构中预留，但当前业务代码未实际使用。

#### 床位状态（beds.status）

| 状态值 | 显示标签 | 含义 |
| --- | --- | --- |
| `available` | 可用 | 空闲床位，可被预约预占 |
| `reserved` | 预占 | 已被某条预约锁定，等待完成入住或被释放 |
| `occupied` | 入住 | 老人已正式入住，床位已占用 |
| `maintenance` | 维护 | 床位维护中（当前无管理入口，仅初始数据存在） |

### A.2 完整状态流转图

```
家属提交 (submit)
        │
        ▼
  ┌───────────┐
  │ submitted │──── 接待员驳回 (reject_reception) ────┐
  │(待初审)    │                                         │
  └─────┬─────┘                                         ▼
        │ 接待员通过 (approve_reception)          ┌──────────┐
        ▼                                         │ rejected │
  ┌──────────────────┐                            │ (已驳回) │
  │reception_approved│── 护士长驳回 (reject_nurse) └────┬─────┘
  │(待护理评估)       │                                   │
  └─────────┬────────┘                                   │ 家属重提 (resubmit)
            │ 护士长通过 (approve_nurse)                 │ （补充附件，重新预占床位）
            ▼                                            │
  ┌──────────────┐                                       │
  │ nurse_approved│── 财务驳回 (reject_finance) ─────────┘
  │(待押金确认)    │
  └───────┬──────┘
          │ 财务确认押金 (confirm_deposit)
          ▼
  ┌──────────────────┐
  │deposit_confirmed │
  │   (已入住)        │  ◄── 流程终点
  └──────────────────┘

家属可在以下任一步骤撤回 (withdraw)：
  submitted / reception_approved / nurse_approved
          │
          ▼
    ┌───────────┐
    │ withdrawn │  ◄── 流程终点，不可恢复
    │ (已撤回)   │
    └───────────┘
```

### A.3 各节点详细说明

以下按执行顺序逐个说明每个节点的触发条件、参与角色、数据变化。

---

#### 节点 1：家属提交预约（submit）

- **触发条件**：家属在前端填写预约表单（申请人、老人信息、护理等级、附件名称、押金），点击提交。
- **参与角色**：家属（`family`）
- **后端入口**：`POST /api/reservations`，见 [server.js#L405-L416](file:///d:/project/work/work-r/rw-carebed-代码理解-25/rw-carebed-代码理解-25/backend/server.js#L405-L416)
- **核心逻辑**：`createReservation()`，见 [server.js#L280-L303](file:///d:/project/work/work-r/rw-carebed-代码理解-25/rw-carebed-代码理解-25/backend/server.js#L280-L303)

**数据变化**：

| 数据项 | 变化内容 | 说明 |
| --- | --- | --- |
| `reservations` | 新增一条记录 | `status = "submitted"`，`version = 1`，生成 `res-XXX` 编号 |
| `beds` | 匹配床位 `available → reserved` | 优先匹配同护理等级的可用床位，找不到则退让至任意可用床位；见 `findAvailableBed()` [server.js#L195-L198](file:///d:/project/work/work-r/rw-carebed-代码理解-25/rw-carebed-代码理解-25/backend/server.js#L195-L198) |
| `beds.reservationId` | 绑定新预约 ID | 床位与预约建立关联 |
| `reservations.bedId` | 写入床位 ID | 预约记录中保存分配的床位 |
| `reservation_history` | 追加一条 submit 记录 | `action = "submit"`，`fromStatus = null`，`toStatus = "submitted"`，备注含预占的床位编号 |
| `reservations.attachments` | 按附件名称生成附件列表 | 名称含 `deposit` 的归类为押金材料，其余为普通材料 |

**首页统计同步更新**：
- 可用床位 `bedsAvailable` -1
- 预占床位 `bedsReserved` +1
- 待处理申请 `pendingReservations` +1

---

#### 节点 2：接待员初审通过（approve_reception）

- **触发条件**：预约处于 `submitted` 状态，接待员点击「初审通过」。
- **参与角色**：接待员（`reception`）
- **流转定义**：见 `transitions.approve_reception` [server.js#L31-L37](file:///d:/project/work/work-r/rw-carebed-代码理解-25/rw-carebed-代码理解-25/backend/server.js#L31-L37)
- **核心逻辑**：`applyAction()` 的通用审批分支，见 [server.js#L360-L364](file:///d:/project/work/work-r/rw-carebed-代码理解-25/rw-carebed-代码理解-25/backend/server.js#L360-L364)

**数据变化**：

| 数据项 | 变化内容 |
| --- | --- |
| `reservations.status` | `submitted → reception_approved` |
| `reservations.rejectReason` | 清空（如有旧驳回原因） |
| `reservations.version` | +1（乐观锁版本号） |
| `reservations.updatedAt` | 刷新为当前时间 |
| `reservation_history` | 追加一条 approve 记录，`fromStatus = "submitted"`，`toStatus = "reception_approved"` |

**床位状态**：不变（仍为 `reserved`）。

**首页统计同步更新**：
- 待处理申请数不变（`submitted` 和 `reception_approved` 均计入 pending 集合）

---

#### 节点 3：护士长护理评估通过（approve_nurse）

- **触发条件**：预约处于 `reception_approved` 状态，护士长点击「评估通过」。
- **参与角色**：护士长（`nurse`）
- **流转定义**：见 `transitions.approve_nurse` [server.js#L38-L44](file:///d:/project/work/work-r/rw-carebed-代码理解-25/rw-carebed-代码理解-25/backend/server.js#L38-L44)

**数据变化**：

| 数据项 | 变化内容 |
| --- | --- |
| `reservations.status` | `reception_approved → nurse_approved` |
| `reservations.rejectReason` | 清空 |
| `reservations.version` | +1 |
| `reservations.updatedAt` | 刷新 |
| `reservation_history` | 追加一条 approve 记录 |

**床位状态**：不变（仍为 `reserved`）。

**首页统计同步更新**：
- 待处理申请数不变

---

#### 节点 4：财务确认押金（confirm_deposit）

- **触发条件**：预约处于 `nurse_approved` 状态，财务点击「确认押金」。
- **参与角色**：财务（`finance`）
- **流转定义**：见 `transitions.confirm_deposit` [server.js#L45-L51](file:///d:/project/work/work-r/rw-carebed-代码理解-25/rw-carebed-代码理解-25/backend/server.js#L45-L51)
- **核心逻辑**：`applyAction()` 中的 `confirm_deposit` 分支 + `occupyBed()`，见 [server.js#L225-L232](file:///d:/project/work/work-r/rw-carebed-代码理解-25/rw-carebed-代码理解-25/backend/server.js#L225-L232) 和 [server.js#L355-L359](file:///d:/project/work/work-r/rw-carebed-代码理解-25/rw-carebed-代码理解-25/backend/server.js#L355-L359)

**数据变化**：

| 数据项 | 变化内容 | 说明 |
| --- | --- | --- |
| `reservations.status` | `nurse_approved → deposit_confirmed` | 流程终点 |
| `beds.status` | `reserved → occupied` | 床位转为正式入住，通过 `occupyBed()` 实现 |
| `beds.updatedAt` | 刷新 |  |
| `reservations.rejectReason` | 清空 |  |
| `reservations.version` | +1 |  |
| `reservations.updatedAt` | 刷新 |  |
| `reservation_history` | 追加一条 confirm_deposit 记录 | 备注：押金已确认，床位转为入住 |

**床位状态**：`reserved → occupied`（关键变化节点）

**首页统计同步更新**：
- 预占床位 `bedsReserved` -1
- 已入住床位 `bedsOccupied` +1
- 待处理申请 `pendingReservations` -1
- 已确认押金总额 `confirmedDepositAmount` +该预约押金金额

---

### A.4 异常分支：驳回、撤回与重提

#### 驳回（接待员 / 护士长 / 财务，三个节点均可驳回）

- **触发条件**：审核角色在对应审批节点点击「驳回」并填写驳回原因（必填）。
- **参与角色**：
  - 接待员驳回：`reject_reception`，从 `submitted → rejected`
  - 护士长驳回：`reject_nurse`，从 `reception_approved → rejected`
  - 财务驳回：`reject_finance`，从 `nurse_approved → rejected`
- **流转定义**：见 [server.js#L59-L79](file:///d:/project/work/work-r/rw-carebed-代码理解-25/rw-carebed-代码理解-25/backend/server.js#L59-L79)
- **核心逻辑**：`applyAction()` 的 reject 分支，见 [server.js#L325-L333](file:///d:/project/work/work-r/rw-carebed-代码理解-25/rw-carebed-代码理解-25/backend/server.js#L325-L333)

**数据变化**：

| 数据项 | 变化内容 | 说明 |
| --- | --- | --- |
| `reservations.status` | 当前状态 → `rejected` |  |
| `reservations.rejectReason` | 保存填写的驳回原因 | 前端 prompt 输入，后端校验非空 |
| `beds` | `reserved → available`，`reservationId` 清空 | 通过 `releaseBed()` 释放床位，见 [server.js#L212-L223](file:///d:/project/work/work-r/rw-carebed-代码理解-25/rw-carebed-代码理解-25/backend/server.js#L212-L223) |
| `reservations.bedId` | 置为 `null` | 预约与床位解绑 |
| `reservations.version` | +1 |  |
| `reservation_history` | 追加一条 reject 记录 | 备注包含驳回原因 |

**床位状态**：`reserved → available`（释放床位）

**首页统计同步更新**：
- 预占床位 `bedsReserved` -1
- 可用床位 `bedsAvailable` +1
- 待处理申请 `pendingReservations` -1
- 已驳回 `rejectedReservations` +1

---

#### 撤回（家属主动取消）

- **触发条件**：预约处于 `submitted` / `reception_approved` / `nurse_approved` 任一状态，家属点击「撤回」。
- **参与角色**：家属（`family`）
- **流转定义**：见 `transitions.withdraw` [server.js#L52-L58](file:///d:/project/work/work-r/rw-carebed-代码理解-25/rw-carebed-代码理解-25/backend/server.js#L52-L58)
- **核心逻辑**：`applyAction()` 的 withdraw 分支，见 [server.js#L334-L338](file:///d:/project/work/work-r/rw-carebed-代码理解-25/rw-carebed-代码理解-25/backend/server.js#L334-L338)

**数据变化**：

| 数据项 | 变化内容 |
| --- | --- |
| `reservations.status` | 当前状态 → `withdrawn`（流程终点，不可恢复） |
| `beds` | `reserved → available`，释放床位 |
| `reservations.bedId` | 置为 `null` |
| `reservations.rejectReason` | 清空 |
| `reservations.version` | +1 |
| `reservation_history` | 追加一条 withdraw 记录 |

**床位状态**：`reserved → available`

**首页统计同步更新**：
- 预占床位 `bedsReserved` -1
- 可用床位 `bedsAvailable` +1
- 待处理申请 `pendingReservations` -1

---

#### 驳回后重提（resubmit）

- **触发条件**：预约处于 `rejected` 状态，家属点击「补材料重提」，填写补充附件名称（逗号分隔，必填）。
- **参与角色**：家属（`family`）
- **流转定义**：见 `transitions.resubmit` [server.js#L80-L87](file:///d:/project/work/work-r/rw-carebed-代码理解-25/rw-carebed-代码理解-25/backend/server.js#L80-L87)
- **核心逻辑**：`applyAction()` 的 resubmit 分支，见 [server.js#L339-L354](file:///d:/project/work/work-r/rw-carebed-代码理解-25/rw-carebed-代码理解-25/backend/server.js#L339-L354)

**数据变化**：

| 数据项 | 变化内容 | 说明 |
| --- | --- | --- |
| `reservations.status` | `rejected → submitted` | 回到待初审状态 |
| `reservations.rejectReason` | 清空 |  |
| `reservations.attachments` | 新附件 **追加到数组头部**（`unshift`），旧附件保留 | 新旧附件共存，历史附件不丢失 |
| `reservations.applicantPhone` | 可更新（默认原值） |  |
| `reservations.elderAge` | 可更新（默认原值），重新校验 55-110 |  |
| `reservations.careLevel` | 可更新（默认原值） |  |
| `beds` | 重新匹配可用床位，`available → reserved` | 调用 `reserveBed()`，因为驳回时已释放 |
| `reservations.bedId` | 写入新分配的床位 ID | 不保证与上次是同一张床 |
| `reservations.version` | +1 |  |
| `reservation_history` | 追加一条 resubmit 记录 | 备注包含新预占的床位编号 |

**床位状态**：`available → reserved`（重新预占）

**首页统计同步更新**：
- 可用床位 `bedsAvailable` -1
- 预占床位 `bedsReserved` +1
- 待处理申请 `pendingReservations` +1
- 已驳回 `rejectedReservations` -1

### A.5 历史记录写入节点

所有历史记录通过 `appendHistory()` 函数统一写入，见 [server.js#L234-L246](file:///d:/project/work/work-r/rw-carebed-代码理解-25/rw-carebed-代码理解-25/backend/server.js#L234-L246)。每次写入生成 `his-XXX` ID，采用 `unshift` 插入数组头部（最新在前）。

历史记录字段包含：`actorRole`、`actorName`、`action`、`fromStatus`、`toStatus`、`note`、`createdAt`。

**以下动作均会写入历史记录**：

| 动作 | action 值 | fromStatus | toStatus | 触发节点 |
| --- | --- | --- | --- | --- |
| 提交预约 | `submit` | `null` | `submitted` | `createReservation()` |
| 接待初审通过 | `approve` | `submitted` | `reception_approved` | `applyAction()` |
| 护士长评估通过 | `approve` | `reception_approved` | `nurse_approved` | `applyAction()` |
| 财务确认押金 | `confirm_deposit` | `nurse_approved` | `deposit_confirmed` | `applyAction()` |
| 接待驳回 | `reject` | `submitted` | `rejected` | `applyAction()` |
| 护士长驳回 | `reject` | `reception_approved` | `rejected` | `applyAction()` |
| 财务驳回 | `reject` | `nurse_approved` | `rejected` | `applyAction()` |
| 家属撤回 | `withdraw` | 当前状态 | `withdrawn` | `applyAction()` |
| 驳回重提 | `resubmit` | `rejected` | `submitted` | `applyAction()` |

### A.6 首页统计数字计算逻辑

统计数字由 `summarize()` 函数实时计算，见 [server.js#L162-L179](file:///d:/project/work/work-r/rw-carebed-代码理解-25/rw-carebed-代码理解-25/backend/server.js#L162-L179)。前端每次操作成功后，后端返回最新 `overview`（含 `stats`），前端直接替换并重新渲染。

| 统计项 | 计算口径 | 受哪些动作影响 |
| --- | --- | --- |
| `bedsTotal` | 床位总数（beds 数组长度） | 不变 |
| `bedsAvailable` | `beds.status === "available"` 的数量 | 提交（-1）、驳回（+1）、撤回（+1）、重提（-1）、押金确认（不变，reserved→occupied） |
| `bedsReserved` | `beds.status === "reserved"` 的数量 | 提交（+1）、驳回（-1）、撤回（-1）、重提（+1）、押金确认（-1） |
| `bedsOccupied` | `beds.status === "occupied"` 的数量 | 押金确认（+1） |
| `pendingReservations` | 状态为 `submitted` / `reception_approved` / `nurse_approved` 的预约数 | 提交（+1）、驳回（-1）、撤回（-1）、重提（+1）、押金确认（-1）、各节点审批通过（不变，集合内转换） |
| `rejectedReservations` | 状态为 `rejected` 的预约数 | 驳回（+1）、重提（-1） |
| `confirmedDepositAmount` | 所有 `deposit_confirmed` 状态预约的 `depositAmount` 之和 | 押金确认（+押金金额） |

### A.7 乐观锁与并发控制

每次状态变更时，`reservations.version` 递增。前端操作时把当前 `version` 传回后端，后端在 `applyAction()` 中校验（[server.js#L317-L319](file:///d:/project/work/work-r/rw-carebed-代码理解-25/rw-carebed-代码理解-25/backend/server.js#L317-L319)），若不一致则返回 409 "记录已被其他人更新，请刷新后再操作"，防止多人同时操作同一条预约产生覆盖。

### A.8 床位匹配规则

`findAvailableBed()` 采用二级匹配策略，见 [server.js#L195-L198](file:///d:/project/work/work-r/rw-carebed-代码理解-25/rw-carebed-代码理解-25/backend/server.js#L195-L198)：

1. **优先匹配同护理等级**：先找 `status === "available"` 且 `careLevel` 与预约一致的床位
2. **退让匹配任意可用**：若第一步未找到，则退让为任意 `status === "available"` 的床位（跨护理等级分配）

若仍无可用床位，提交预约抛出 409 错误。
