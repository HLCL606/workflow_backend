# workflow_backend

Workflow 项目的后端 API，基于 NestJS 12 + Prisma 7 + PostgreSQL 18。

前端在平级目录 `../workflow_frontend`（Next.js，端口 3000），本项目监听 **3001**。

## 技术栈

| 项 | 版本 / 选择 | 说明 |
|---|---|---|
| NestJS | 12.x，**CommonJS** | 不用 ESM，生态兼容性更好 |
| Prisma | 7.10.x | CLI 与 `@prisma/client` 必须同版本 |
| 数据库 | PostgreSQL 18.7（本机安装） | `D:\PostgreSQL\18`，服务名 `postgresql-x64-18` |
| 包管理 | pnpm 12 | 原生模块构建脚本需在 `pnpm-workspace.yaml` 里放行 |
| Node | 22.22 | Prisma 7 与 ESM 依赖都要求 20.19+ / 22.12+ |

## 目录结构

```
workflow_backend/
├── prisma/                              ← Prisma CLI 的目录，工具读，不是运行时代码
│   ├── schema.prisma                    ← 数据模型的唯一真源
│   └── migrations/
│       └── 20261130155623_init/
│           └── migration.sql            ← 建表 SQL，迁移历史
│
├── src/                                 ← 应用源码，编译进 dist
│   ├── main.ts                          ← 启动入口：路由前缀 / CORS / 全局校验 / 端口
│   ├── app.module.ts                    ← 根模块，装配所有子模块
│   ├── app.controller.ts                ← 根路由（自己写，非自动生成）
│   ├── app.service.ts
│   ├── app.controller.spec.ts
│   │
│   ├── prisma/                          ← Nest 侧的数据访问封装
│   │   ├── prisma.service.ts            ← 继承 PrismaClient，注入 PrismaPg adapter
│   │   └── prisma.module.ts             ← @Global()，一次注册全局可用
│   │
│   ├── projects/                        ← 业务模块（示例资源，可照此新增模块）
│   │   ├── projects.module.ts
│   │   ├── projects.controller.ts        ← 路由 /api/projects
│   │   ├── projects.service.ts          ← 业务逻辑，调用 this.prisma.project.*
│   │   ├── dto/
│   │   │   ├── create-project.dto.ts     ← 请求体结构与校验规则
│   │   │   └── update-project.dto.ts     ← PartialType(CreateProjectDto)
│   │   └── entities/
│   │       └── project.entity.ts        ← 脚手架残留，当前未使用
│   │
│   └── generated/
│       └── prisma/                      ← prisma generate 产物，禁止手改
│           ├── client.ts                ← 从这里 import PrismaClient / Project 类型
│           ├── models.ts
│           ├── models/Project.ts
│           └── internal/
│
├── test/                                ← e2e 测试（jest + supertest）
│
├── prisma7.config.ts                    ← Prisma 7 配置：schema 路径、迁移目录、连接串
├── nest-cli.json                        ← 编译配置（deleteOutDir: true）
├── tsconfig.json                        ← 编辑器用的全量类型检查
├── tsconfig.build.json                  ← 构建时只编译 src
├── .env                                 ← DATABASE_URL，不进版本库
├── docker-compose.yml                   ← 备用的容器化数据库，当前未启用
├── pnpm-workspace.yaml                  ← 含 allowBuilds，放行原生模块构建脚本
├── .agents/  .claude/  .windsurf/       ← 各类工具自动生成的说明文件，不影响运行
└── README.md
```

### 三个最容易混淆的地方

**1. 为什么有两个 `prisma` 目录？**

它们的主人和用途完全不同，只是名字撞了：

| 路径 | 属于谁 | 放什么 | 是否进 `dist` |
|---|---|---|---|
| `prisma/` | Prisma CLI 这个命令行工具 | `schema.prisma`、`migrations/` | 否 |
| `src/prisma/` | 你的 Nest 应用 | `PrismaService`、`PrismaModule` | 是 |

`schema.prisma` **不能**放进 `src/prisma/`：`generator.output` 的路径是相对 schema 文件计算的，挪进去会算成 `src/src/generated/prisma`。

**2. 为什么生成的客户端在 `src/generated` 而不在根目录？**

`tsconfig.build.json` 只编译 `src`，生成物放在外面会被构建漏掉，运行时报"找不到模块"。所以 `schema.prisma` 里写的是：

```prisma
output = "../src/generated/prisma"
```

**3. 为什么 import 路径不是 `@prisma/client`？**

Prisma 7 的新 generator 把客户端生成到你指定目录，不再往 `@prisma/client` 包里塞代码。所以正确写法是：

```ts
import { PrismaService } from '../prisma/prisma.service';
import type { Project } from '../generated/prisma/client';   // ← 不是 @prisma/client
```

## 启动顺序

顺序不能颠倒，反了会看到 `ECONNREFUSED`，容易怀疑配置写错。

```bash
# 1. 确认 PostgreSQL 服务在跑（Windows 服务，开机自启）
netstat -ano | findstr :5432

# 2. 安装依赖
pnpm install

# 3. 配置 .env（已有则跳过）
#    DATABASE_URL="postgresql://postgres:密码@localhost:5432/workflow_dev?schema=public"
#    PORT=3001

# 4. 应用迁移，建表
pnpm exec prisma migrate dev

# 5. 启动
pnpm start:dev
```

启动成功后访问 `http://localhost:3001/api/projects`，返回 `[]` 即正常。

## 一次请求的完整链路

以 `GET /api/projects` 为例，文件按顺序参与：

```
浏览器 / curl
   │
   ├─ main.ts               全局前缀 /api、ValidationPipe、CORS、监听 3001
   │
   ├─ app.module.ts         imports: [PrismaModule, ProjectsModule]
   │
   ├─ projects.controller.ts   @Controller('projects') + @Get()
   │
   ├─ projects.service.ts      findAll() → this.prisma.project.findMany()
   │
   ├─ prisma.service.ts        继承生成的 PrismaClient，持有一个连接池
   │
   └─ Prisma → 生成 SQL → TCP 5432 → PostgreSQL → 结果转成 TS 对象原路返回
```

三层职责一句话概括：

- **controller** 只负责"哪个 URL、什么方法、拿什么参数、返回什么状态码"
- **service** 放业务规则和数据库调用
- **prisma** 负责把对象操作翻译成 SQL，不用手写 SQL 字符串

## 常用命令

| 操作 | 命令 |
|---|---|
| 开发启动（watch） | `pnpm start:dev` |
| 生产构建 | `pnpm build` |
| 运行构建产物 | `pnpm start:prod` |
| 单元测试 / e2e | `pnpm test` / `pnpm test:e2e` |
| 改完模型后生成迁移 | `pnpm exec prisma migrate dev --name 描述` |
| 只刷新类型客户端 | `pnpm exec prisma generate` |
| 查看/编辑数据（浏览器） | `pnpm exec prisma studio` |
| 直接查表（命令行） | `psql -U postgres -d workflow_dev` |
| 重置数据库（会清空数据） | `pnpm exec prisma migrate reset --force` |

## 当前进度

- [x] Nest 项目骨架、全局配置（前缀 / CORS / 校验 / 3001 端口）
- [x] Prisma 接入：`PrismaService` + `@Global` 模块 + driver adapter
- [x] `Project` 模型与初始迁移
- [x] projects 的 CRUD 接口（接 Prisma，含 404 处理）
- [ ] 注册 / 登录 / JWT 鉴权（未开始）
- [ ] User 模型（未建）

## 补充说明

**数据库为什么是本机而不是容器。** 项目里留了 `docker-compose.yml`，但当前用的是本机安装的 PostgreSQL。两者不要同时启动，否则 5432 端口冲突。想切回容器：停掉 Windows 服务 → `docker compose up -d`。

**`.env` 不进 git。** 里面是数据库密码。`prisma7.config.ts` 通过 `process.env.DATABASE_URL` 读它，`PrismaService` 启动时也会加载。

**生成物不要手改。** `src/generated/prisma/` 每次 `prisma generate` 都会覆盖，要改就改 `schema.prisma` 再重新生成。
