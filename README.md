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
