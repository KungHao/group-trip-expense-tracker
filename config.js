// 多人即時同步設定
// 1. 先在 Supabase 建立專案，並執行 supabase/schema.sql
// 2. 把 Project URL 和 anon public key 填在下面
// 注意：只能填 anon public key，絕對不要把 service_role key 放進網站程式碼。
window.APP_CONFIG = {
  supabaseUrl: "",
  supabaseAnonKey: ""
};
