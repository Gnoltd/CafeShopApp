# PhaDinCafe AWS Infrastructure (Terraform)

Khung IaC cho hạ tầng AWS của PhaDinCafe trong kế hoạch migration Vercel + Supabase → Cloudflare + AWS:
- **RDS PostgreSQL 17** (`rds.tf`): Single-AZ `db.t4g.micro`, mã hóa ổ đĩa (`storage_encrypted = true`), bắt buộc TLS (`rds.force_ssl = 1`), backup 7 ngày, Security Group khóa theo `db_allowed_cidrs`.
- **Cognito User Pool** (`cognito.tf`): Chỉ quản trị viên tạo tài khoản (`allow_admin_create_user_only = true`), mật khẩu mạnh >= 12 ký tự, tùy chọn TOTP MFA miễn phí, confidential client cho Cloudflare Workers.
- **IAM Least-Privilege** (`iam.tf`): Quyền gọi Cognito thu hẹp đúng ARN User Pool cho service credential của Workers.
- **AWS Budgets** (`budgets.tf`): Cảnh báo chi phí ở các ngưỡng `$1`, `$5`, `$15` (Actual 80% + Forecasted 100%).

## Lưu ý bảo mật & điều kiện tiên quyết trước khi `terraform apply`

1. **Selected Region của project:** Đã xác nhận qua AWS SCP thực tế là **`ap-south-1`** (`~/.aws/config`, profile `phadincafe`, project `048694066312`). Mọi tài nguyên Regional phải nằm trong `ap-south-1`.
2. **Trạng thái project AWS:** Project `048694066312` đang `ACTIVE` (gói `FREE`, còn `$100 USD` credit đến `2027-06-29`); EC2 default VPC (`vpc-020ab8207745c1c73`), RDS và Cognito đều sẵn sàng ở `ap-south-1`.
3. **IAM Access Analyzer:** Policy trong `iam.tf` đã được kiểm chứng qua `aws accessanalyzer validate-policy` (`ap-south-1`, `IDENTITY_POLICY`) với kết quả **0 findings** (`{"findings": []}`). Luôn chạy lại `validate-policy` nếu chỉnh sửa danh sách quyền trong `iam.tf`.
4. **Không lưu mật khẩu vào git:** Truyền `TF_VAR_db_master_password` qua biến môi trường hoặc `terraform.tfvars` (đã nằm trong `.gitignore`).
