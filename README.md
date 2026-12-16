# 一起記帳｜Group Trip Expense Tracker

一個簡單的手機網頁記帳工具，跟朋友出去玩時可以一起記錄支出，最後算出誰要給誰多少錢。

## 功能

- 開記帳專案，新增或移除成員
- 記錄每一筆是誰出錢、總金額多少、要跟哪些人分
- 分攤預設平分，也可以自行輸入某個人要付多少，其餘的人自動平分剩下的金額
- 單筆支出可以編輯或刪除
- 按「結帳」查看最後分帳結果：誰要給誰多少錢
- 每個人結帳完畢後可以按「結帳完畢」，畫面會顯示已結帳
- 結帳後若再修改支出，已結帳狀態會自動重置，避免用到舊金額
- 支援 TWD、JPY、USD、KRW、THB、EUR

## 使用方式

直接開啟 GitHub Pages 網站即可使用，不需要安裝 App。

多人同步已透過 Supabase 開啟：建立專案後把分享連結或 6 碼專案代碼給朋友，朋友打開就能加入同一個專案一起記帳，修改會自動同步。

## 自行架設多人同步（Supabase）

如果你 fork 這個專案想用自己的資料庫，照下面設定：

1. 到 [Supabase](https://supabase.com/) 建立一個免費專案。
2. 在 Supabase 的 SQL Editor 執行 [`supabase/schema.sql`](supabase/schema.sql)。
3. 到專案的 **Settings → API**，複製 **Project URL** 和 **anon public key**。
4. 把這兩個值填進 [`config.js`](config.js)：

   ```js
   window.APP_CONFIG = {
     supabaseUrl: "https://你的專案.supabase.co",
     supabaseAnonKey: "你的 anon public key"
   };
   ```

5. 重新部署後，建立專案的人把分享連結或 6 碼專案代碼給朋友，朋友打開就能加入同一個專案。

> 安全提醒：只能把 **publishable key** 放進 `config.js`，絕對不要放 `service_role` / secret key。資料表本身不開放直接存取，只能透過必須帶專案代碼的函式讀寫單一專案；知道專案代碼的人就能查看和修改該專案，所以不要把代碼公開貼在網路上。這是給朋友小團體使用的簡單權限模型，不適合存放敏感財務資料。

## 本機開發

這是純靜態網站，沒有 build 步驟。用任何靜態伺服器開啟即可，例如：

```bash
python3 -m http.server 8000
```

然後開啟 <http://localhost:8000>。

## 測試

分帳計算有 Node.js 測試：

```bash
node --test
```
