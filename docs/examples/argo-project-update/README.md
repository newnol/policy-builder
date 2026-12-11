# Argo CD: mô phỏng đổi project / Simulate a project update

| Ô trong Policy Builder | Nội dung mẫu |
| --- | --- |
| **Policy** | [Policy Audit gốc của Kyverno](policy.yaml) |
| **Context** | [CRD và bản Application trước khi sửa](context.yaml) |
| **Resources** | [Bản đã đổi project](resources-changed.yaml) **hoặc** [bản giữ nguyên project](resources-unchanged.yaml) |

Dùng một workspace thử riêng với đúng một Application trong **Resources**, rồi bấm **Save & run**. Không cần kết nối cluster. Context khai báo `UPDATE` và chứa bản cũ; hai bản phải có cùng `apiVersion`, `kind`, namespace và tên. CRD chỉ cung cấp thông tin loại tài nguyên để đối chiếu, không được triển khai. Mẫu dùng dữ liệu giả; không dán Secret hoặc dữ liệu nhạy cảm vào workspace lưu trên trình duyệt.

| Thử nghiệm | Kết quả mong đợi |
| --- | --- |
| Project từ `default` sang `other-project` | **Audit**: báo vi phạm, không phải chặn request. |
| Hai bản cùng project `default` | **Pass**. |
| Giữ CRD, bỏ document nhỏ bắt đầu bằng `admission:` | **Out of scope**: mặc định là `CREATE`; policy chỉ kiểm tra `UPDATE`. |
| Thiếu bản cũ, hoặc tên/namespace hai bản khác nhau | Lỗi Context; không suy đoán kết quả. |

**English:** Paste the three linked inputs into a separate workspace and select **Save & run**. Use one Application at a time. The unchanged project passes, a changed project produces an Audit finding, and CREATE is out of scope. If the prior object is missing or the object identities differ, the Context is rejected. The CRD is only a local description, not an instruction to install a CRD. No cluster is contacted.

Policy source: [exact upstream template](https://github.com/kyverno/policies/blob/39ad3cebdfcd9da4cd8129f36ae9b0f4016d5d27/argo-vpol/application-prevent-updates-project/application-prevent-updates-project.yaml). See the [Kubernetes admission request fields](https://kubernetes.io/docs/reference/access-authn-authz/extensible-admission-controllers/#request).
