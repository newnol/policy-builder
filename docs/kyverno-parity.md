# Policy Builder và Kyverno: đã đối chiếu được đến đâu?

Policy Builder là **simulator offline**, không phải admission controller.
Bộ test này đưa cùng policy và manifest mẫu vào hai bên. Nó tách ba thứ:
**có nằm trong phạm vi không**, **biểu thức pass/fail**, và **hành động khai báo
Deny/Audit/Warn**. Report từ CLI không phải quyết định của kube-apiserver.

## Phạm vi đã kiểm

| Nhóm                   | Test cases | Điều đã xác minh                                                                                                                                                                                                                            |
| ---------------------- | ---------: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CEL scope + validate   |         19 | 3 action × 5 selector; mỗi tổ hợp kiểm 9 Pod + 3 ConfigMap ở 3 namespace (180 so sánh). Có label đúng, rỗng, thiếu; có selector bị bỏ, `{}`, chọn tên, chọn label thật và không khớp.                                                       |
| Ba pack CEL            |         68 | 34 policy × đầu vào pass/vi phạm. 68 verdict tương ứng với dữ liệu ngoại lệ trống; 34 vi phạm được phát hiện.                                                                                                  |
| CEL exception mẫu      |          2 | 6 Pod × có/không exception; chỉ Pod đúng tên và namespace đổi kết quả. Chỉ áp dụng cho demo ghim sẵn, không phải hỗ trợ exception YAML tùy ý.                                                                                               |
| Kubernetes native VAP  |          3 | Có binding, thiếu binding, sai scope. CLI v1.20.0 có thể đánh giá predicate khi **chưa có binding**; simulator không coi đó là policy đang có hiệu lực trong admission.                                                                     |
| Legacy `ClusterPolicy` |          8 | Validate pattern, literal deny, Audit/Enforce và so sánh **object sau strategic merge**, không chỉ đếm pass. Đối chiếu bằng 1.19.1 vì [1.20 đã bỏ bộ máy legacy](https://main.kyverno.io/blog/2026/11/12/announcing-kyverno-release-1.20/). |

### Lưu ý khi đọc kết quả

Có thêm sáu ca đối chiếu trực tiếp cho wildcard key và phạm vi root CREATE
so với subresource/API version/scope. Báo cáo rule không thay cho admission.

- Với `namespaceSelector` dùng label tùy chỉnh, Policy Builder đọc manifest
  Namespace; `kyverno apply` cần [`--values-file` để mock namespace](https://kyverno.io/docs/subprojects/kyverno-cli/).
  Test chuyển cùng một dữ liệu Namespace sang cả hai định dạng, và có đối chứng
  bỏ mock. Policy `disallow-default-namespace` cũng có đối chứng thiếu
  `namespaceObject`: CLI lỗi thay vì pass/fail.
- Audit/Warn trong simulator là kết quả dự kiến từ cấu hình, không xác minh HTTP
  warning, webhook deny hay PolicyReport thật. Không suy ra admission bị chặn từ
  `kyverno apply` trả `fail`.
- Các giới hạn khác: [Supported policy behavior](supported-behavior.md). Một
  policy có một case pass không chứng minh mọi nhánh hay toàn bộ API đã hỗ trợ.

## Chạy lại

Cài [Kyverno CLI 1.20.0](https://github.com/kyverno/kyverno/releases/tag/v1.20.0)
và [1.19.1](https://github.com/kyverno/kyverno/releases/tag/v1.19.1) vào hai vị trí
riêng, đối chiếu SHA-256 của archive tương ứng.

```sh
KYVERNO_PARITY_CLI=/path/to/kyverno-1.20.0 \
KYVERNO_PARITY_LEGACY_CLI=/path/to/kyverno-1.19.1 \
KYVERNO_PARITY_REPORT=/tmp/kyverno-offline-parity.json \
  bun run test src/test/kyverno-upstream-parity.test.ts
```

Không có hai biến CLI thì các suite tương ứng được skip. Job CI riêng tải đúng
phiên bản và kiểm SHA-256; giữ kết quả JSON để xem các ca lệch. Fixtures không có
dữ liệu thật. Harness không dùng `--cluster`, không dùng kubeconfig người dùng,
và không yêu cầu registry, credentials hay cài policy vào bất kỳ cluster nào.

## Đợt tiếp theo: chạy trên cluster dùng một lần

Job CI **Check real Kyverno admission in Kind** dùng cùng 5 phạm vi và 12
resource mẫu với Deny và Warn, tổng 120 server-side dry-run. Riêng fixture Audit tạo ba ConfigMap thật trên cluster tạm: đúng label, thiếu label và ngoài namespace áp dụng.
Cả ba phải được API lưu. Hai ca trong phạm vi phải có PolicyReport đúng UID, policy, rule và nguồn admission:
đúng label → `pass`; thiếu label → `fail` nhưng **không bị chặn**. Ca ngoài phạm vi chỉ xác minh API cho tạo, không lấy việc thiếu report làm bằng chứng. Background scan đã tắt.
Xem log của [job CI theo commit](https://github.com/newnol/policy-builder/actions/workflows/ci.yml): hết thời gian mà chưa có report là chưa xác minh, không phải pass.
Đây chỉ là đối chiếu một policy với Kyverno 1.20.0, không bảo đảm mọi policy Audit đều khớp.

Dựng cluster Kind sạch với kubeconfig riêng và ghim phiên bản Kubernetes,
Kyverno, CRD và Helm. Chạy test trên namespace mẫu, không dùng production.
Giữ ba cột độc lập: Policy Builder, Kyverno CLI, admission/đầu ra live.
Mỗi tính năng có case pass, fail và out-of-scope/unknown thích hợp.

1. **Admission và action:** thử API CREATE/UPDATE và subresource
   `pods/ephemeralcontainers`; kiểm tra Deny (HTTP Status), Warn (warning
   header), Audit (object được tạo và report xuất hiện). Thử namespace hệ
   thống theo resource filters, cấu hình webhook, failurePolicy, timeout và
   khác biệt quyền theo caller. Không dùng CLI thay cho cột API.
2. **Exception và autogen:** exception đúng/sai namespace, không bật
   exception, kết hợp nhiều policy, VAP binding/params; đo Deployment/Job/
   CronJob qua controller, không chỉ lấy template làm Pod.
3. **Đối tượng sau xử lý:** CEL MutatingPolicy, JSON Patch và foreach legacy,
   so sánh object trả về; GeneratingPolicy và DeletingPolicy kiểm tra
   đối tượng phát sinh/xóa và đồng bộ lại sau thay đổi. Chạy trong chính
   namespace canary với dữ liệu giả.
4. **Phụ thuộc hệ thống:** ImageValidatingPolicy dùng registry test và
   artifact test, chữ ký hợp lệ/không có/sai digest; lookup ConfigMap/API,
   RBAC, Background scan và PolicyReport. Với phần simulator chưa mô phỏng,
   test phải giữ trạng thái Unknown/Not simulated thay vì tô xanh.

Chỉ gọi một tính năng “khớp admission” khi fixture đó đã chạy trên cluster và
có bằng chứng tương ứng như Status, object sau xử lý, warning header hoặc
PolicyReport. Lượt dry-run không thay cho báo cáo được lưu hoặc hoạt động nền.
