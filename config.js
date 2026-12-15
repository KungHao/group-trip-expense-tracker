// 多人即時同步設定（Supabase）
// 這裡放的是 publishable key，本來就設計成可以公開在網站程式碼中，
// 資料存取由資料庫的 RLS policy 控制。
// 絕對不要把 service_role / secret key 放進網站程式碼。
window.APP_CONFIG = {
  supabaseUrl: "https://kiaifddcqurwzulkibdl.supabase.co",
  supabaseAnonKey: "sb_publishable_c-UkIYf7w7JwK6FXpDz-ag_EkyTym7_"
};
