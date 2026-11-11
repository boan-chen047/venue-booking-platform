# 步驟定義

`features/*.feature` 裡的每一句（假設／當／那麼）都要在這裡寫一個對應的步驟定義，情境才會真的執行。

- 共用的 `Given`、`When`、`Then` 從 `fixtures.ts` 匯入。
- 依功能分檔，例如 `A1_登入.ts`；很多功能都用到的句子（「今天是 ＿」「＿ 已登入」）放 `共用.ts`。
- 還沒有步驟定義的情境會被跳過（`playwright.config.ts` 的 `missingSteps: 'skip-scenario'`），跑測試時列為 skipped，寫好步驟後才會執行。

執行：

```bash
pnpm test:bdd
```
