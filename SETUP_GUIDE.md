# AggregateCard — 新机器部署指南

> 本文档详细记录了在**新电脑上**部署 AggregateCard 项目的全部步骤，
> 包括 SDK 安装、证书申请、签名配置等踩坑要点。

---

## 第一步：安装 DevEco Studio

从华为官网下载 **DevEco Studio 26.x**，版本不限。安装后启动。

## 第二步：安装 OpenHarmony SDK API 23

1. DevEco Studio → **File → Settings → OpenHarmony SDK**
2. SDK 路径：可以默认，也可以自定义
3. 勾选 **API 23** 下的组件：ArkTS、JS、Native、Previewer、Toolchains
4. 点 Apply 等待下载

> ⚠️ 手机系统是 HarmonyOS 6.1.0 (API 23)，必须用 API 23 SDK

## 第三步：打开项目

1. DevEco Studio → **File → Open** → 选择本项目文件夹
2. 弹窗问 Trust → 点 **Trust**
3. 等 IDE 识别完成，点右上角 **Sync Now**

## 第四步：获取手机 UDID

**手机上：**
1. 设置 → 关于手机 → 版本号 → 连续点 7 次进开发者模式
2. 设置 → 系统和更新 → 开发人员选项 → **USB调试** 打开

**电脑上（连 USB）：**
```bash
# 方式一：使用 hdc
hdc shell bm get --udid

# 方式二：在手机开发者选项中查看"设备 UDID"
```

> ✅ 手机连接后下拉通知栏应显示 **"已连接 USB 调试"**

## 第五步：注册设备 + 申请调试证书

1. 打开 https://developer.huawei.com → 登录华为账号
2. 进入 **AppGallery Connect** → **用户与访问** → **设备管理**
3. 点 **添加设备**，粘贴 UDID，保存

### 5.1 创建 App ID
- **应用名称**：`AggregateCard`
- **应用包名**：`com.aggregate.card`
- **平台**：HarmonyOS

> 开放能力中，**定位服务**和 **华为账号**是默认勾选的，无需额外申请。
> 其余小项（室内高精度定位等）不需要，不勾选。

### 5.2 创建调试证书
1. **用户与访问** → **证书管理**
2. 点 **新增证书**，类型选 **调试证书**
3. 上传 CSR 文件（需用 ECDSA 算法生成）

#### CSR 生成方法（Python）
```python
from cryptography import x509
from cryptography.x509.oid import NameOID
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.backends import default_backend
from cryptography.hazmat.primitives import serialization

key = ec.generate_private_key(ec.SECP256R1(), default_backend())
subject = x509.Name([
    x509.NameAttribute(NameOID.COUNTRY_NAME, "CN"),
    x509.NameAttribute(NameOID.COMMON_NAME, "AggregateCard"),
])
csr = x509.CertificateSigningRequestBuilder().subject_name(subject).sign(key, hashes.SHA256(), default_backend())

with open("debug.csr", "wb") as f:
    f.write(csr.public_bytes(serialization.Encoding.PEM))
with open("debug.key", "wb") as f:
    f.write(key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
```

> 🔑 **关键**：项目 `signAlg: SHA256withECDSA`，CSR **必须用 ECDSA 算法**，不能用 RSA！

4. 提交后下载 `.cer` 文件

### 5.3 创建 Profile
1. **用户与访问** → **Profile 管理**
2. 点 **新增 Profile**
3. 选择：
   - **应用**：选刚创建的 AggregateCard
   - **调试证书**：选刚创建的证书
   - **设备**：选添加的手机
4. ACL 权限：**不是必填项**（非星号），可跳过
5. 创建成功后下载 `.p7b` 文件

### 5.4 下载的文件

将以下文件放入项目目录（与 `build-profile.json5` 同级）：
- `My-Card.cer` — 调试证书（含完整证书链：根CA + 中间CA + 叶证书）
- `cardDebug.p7b` — Profile

### 5.5 生成带证书链的密钥库（p12）

> 华为下载的 .cer 文件包含 3 个证书，必须用第 3 个（调试叶证书）+ 第 2 个（中间 CA）+ 第 1 个（根 CA）。

```python
from cryptography import x509
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.backends import default_backend
from cryptography.hazmat.primitives.serialization import pkcs12
import os

os.chdir(r"项目目录")

# 读取证书链
with open("My-Card.cer", "rb") as f:
    certs = list(x509.load_pem_x509_certificates(f.read()))

leaf = certs[2]   # 第3个：调试证书
inter = certs[1]   # 第2个：中间CA
root_ = certs[0]   # 第1个：根CA

# 读取之前保存的私钥
with open("debug.key", "rb") as f:
    private_key = serialization.load_pem_private_key(f.read(), password=None)

# 生成 p12
p12_data = pkcs12.serialize_key_and_certificates(
    name=b"debugKey",
    key=private_key,
    cert=leaf,
    cas=[inter, root_],
    encryption_algorithm=serialization.BestAvailableEncryption(b"12345678")
)
with open("debug_ec_chain.p12", "wb") as f:
    f.write(p12_data)
```

## 第六步：配置签名

**方式一：自动配置（推荐）**

1. 清空 `build-profile.json5` 中的 `signingConfigs` 字段（设为 `[]`）
2. DevEco Studio → **File → Project Structure → Signing Configs**
3. 点 **"+"** 添加配置
4. 选三个文件：
   - **密钥库**：`debug_ec_chain.p12`（密码：`12345678`）
   - **证书**：`My-Card.cer`
   - **Profile**：`cardDebug.p7b`
5. **别名**：`debugKey`
6. 点确定，DevEco Studio 会自动加密密码并保存

**方式二：手动配置**

将 `build-profile.json5` 的 `signingConfigs` 配置为：
```json5
"signingConfigs": [
  {
    "name": "default",
    "material": {
      "storeFile": "debug_ec_chain.p12",
      "storePassword": "（由 Studio 加密生成）",
      "keyAlias": "debugKey",
      "keyPassword": "（由 Studio 加密生成）",
      "signAlg": "SHA256withECDSA",
      "profile": "cardDebug.p7b",
      "certpath": "My-Card.cer"
    }
  }
]
```

> ⚠️ **密码要求**：明文密码需 ≥ 32 位且为奇数。建议由 DevEco Studio 自动加密处理。

## 第七步：运行

1. 手机连电脑 USB（通知栏显示"已连接 USB 调试"）
2. DevEco Studio 点绿色三角 **▶ Run**
3. 安装成功后，手机桌面 **长按 → 服务卡片 → 找到 AggregateCard**
4. 拖到桌面，即可看到聚合卡片

---

## 常见问题

### Q: 签名报 "The length of ... is an even number"
**原因**：密码长度需为奇数（华为要求）
**解决**：由 DevEco Studio 自动管理密码，不要手动填写

### Q: 签名报 "Cannot read the array length"
**原因**：p12 不包含证书链，或私钥与证书不匹配
**解决**：重新生成 p12，确保包含 leaf cert + intermediate + root CA 的证书链

### Q: .cer 文件中包含多个证书？
**华为的 .cer 包含 3 个证书**（根CA → 中间CA → 调试证书）:
- 证书 1：Huawei CBG Root CA G2（CA=True）
- 证书 2：Huawei CBG Developer Relations CA G2（CA=True）
- 证书 3：你的调试证书（CA=False，就是你上传 CSR 生成的）

### Q: 自动签名 vs 手动签名？
DevEco Studio 支持自动签名。但如果有多台设备调试，或需要断网调试，推荐手动签名。
本项目的配置已准备好手动签名所需的所有文件。

---

*最后更新：2026-07-01*

---

## 使用说明

### 如何新建日程？

**不用连电脑。** 手机桌面操作即可：

1. **点击桌面上的聚合卡片** → 自动打开应用（Index 页面）
2. 选择日程类型：**全天·跨周** 或 **特定时间**
3. 输入标题（多条用逗号分隔）
4. 选日期/时间范围
5. 点 **保存日程**
6. 首次保存会弹窗请求**日历权限**，点允许
7. 回到桌面，每 30 分钟卡片会刷新显示新日程
8. 系统日历也会同步显示，并有提醒功能