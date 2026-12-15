const test = require("node:test");
const assert = require("node:assert/strict");
const { splitAmountCents, calculateBalances, calculateTransfers } = require("../app.js");

const members = [
  { id: "a", name: "阿明" },
  { id: "b", name: "小華" },
  { id: "c", name: "小美" }
];

test("平均分帳時餘數會逐分分配，總和不變", () => {
  const shares = splitAmountCents(10000, ["a", "b", "c"]); // 100.00 分給 3 人
  assert.deepEqual([...shares.values()], [3334, 3333, 3333]);
  assert.equal([...shares.values()].reduce((sum, value) => sum + value, 0), 10000);
});

test("結帳結果：誰要給誰多少錢", () => {
  const project = {
    members,
    expenses: [
      // 阿明付晚餐 900，三人分
      { id: "1", title: "晚餐", amountCents: 90000, payerId: "a", participantIds: ["a", "b", "c"] },
      // 小華付計程車 300，只跟小美分
      { id: "2", title: "計程車", amountCents: 30000, payerId: "b", participantIds: ["b", "c"] }
    ]
  };

  const balances = calculateBalances(project);
  const byId = Object.fromEntries(balances.map((balance) => [balance.member.id, balance]));
  assert.equal(byId.a.netCents, 60000); // 付 900，應分攤 300，應收 600
  assert.equal(byId.b.netCents, -15000); // 付 300，應分攤 300+150=450，應付 150
  assert.equal(byId.c.netCents, -45000); // 沒付，應分攤 300+150=450，應付 450

  const transfers = calculateTransfers(balances).map((transfer) => ({
    from: transfer.from.id,
    to: transfer.to.id,
    amountCents: transfer.amountCents
  }));
  assert.deepEqual(transfers, [
    { from: "c", to: "a", amountCents: 45000 },
    { from: "b", to: "a", amountCents: 15000 }
  ]);
});

test("大家剛好打平時不需要轉帳", () => {
  const project = {
    members: members.slice(0, 2),
    expenses: [
      { id: "1", title: "午餐", amountCents: 20000, payerId: "a", participantIds: ["a", "b"] },
      { id: "2", title: "咖啡", amountCents: 20000, payerId: "b", participantIds: ["a", "b"] }
    ]
  };
  assert.deepEqual(calculateTransfers(calculateBalances(project)), []);
});
