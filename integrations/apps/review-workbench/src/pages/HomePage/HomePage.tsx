export default function HomePage() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-2 p-6 text-center">
      <h1 className="text-xl font-bold">工单审核工作台</h1>
      <p className="text-sm text-muted-foreground">移动端人工审核（看图 / 判定层）</p>
      <p className="text-xs text-muted-foreground">
        请通过工单通知卡片进入，或访问 /review?review_id=xxx
      </p>
    </div>
  );
}
