import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";

// ---- 类型：对应文档 (4.1) 审核负载契约 ----
interface ReviewImage {
  image_id: string;
  url: string;
}
interface ImageClassification {
  image_id: string;
  image_type: string;
  reason: string;
}
interface FieldValue {
  value: string | number | null;
  status: "CONFIRMED" | "UNCERTAIN";
  evidence: string;
}
interface ReviewPayload {
  review_id: string;
  task_category: string;
  task_application: string;
  rule_version: string;
  upload_time: string;
  reference_images: ReviewImage[];
  user_images: ReviewImage[];
  image_classifications: ImageClassification[];
  fields: Record<string, FieldValue>;
  review_status: "PASS" | "FAIL" | "VAGUE";
  final_reason: string;
}
interface QueueItem {
  review_id: string;
  task_category: string;
  task_application: string;
  review_status: "PASS" | "FAIL" | "VAGUE";
}
interface ReviewList {
  total: number;
  counts: { PASS: number; FAIL: number; VAGUE: number };
  updated_at: string;
  items: QueueItem[];
}

const API_BASE: string = import.meta.env.VITE_API_BASE ?? "";

const MOCK_LIST: ReviewList = {
  total: 3,
  counts: { PASS: 1, FAIL: 1, VAGUE: 1 },
  updated_at: "2026-08-22 19:22",
  items: [
    { review_id: "RW-20260820-0451", task_category: "提现", task_application: "com.kwai.theater", review_status: "VAGUE" },
    { review_id: "RW-20260820-0450", task_category: "收藏签到", task_application: "com.taobao.idlefish", review_status: "VAGUE" },
    { review_id: "RW-20260820-0449", task_category: "充值", task_application: "com.netease.my.mj", review_status: "FAIL" },
  ],
};

const MOCK_DETAIL: ReviewPayload = {
  review_id: "RW-20260820-0451",
  task_category: "提现",
  task_application: "com.kwai.theater",
  rule_version: "提现V1",
  upload_time: "2026-08-20 08:12",
  reference_images: [
    { image_id: "ref_1", url: "" },
    { image_id: "ref_2", url: "" },
  ],
  user_images: [
    { image_id: "user_1", url: "" },
    { image_id: "user_2", url: "" },
  ],
  image_classifications: [
    { image_id: "ref_1", image_type: "REFERENCE_SCREEN", reason: "带「图例」标识的参考案例图" },
    { image_id: "ref_2", image_type: "REFERENCE_SCREEN", reason: "带「图例」标识的参考案例图" },
    { image_id: "user_1", image_type: "APP_SCREEN", reason: "展示应用功能界面，无支付/提现语义" },
    { image_id: "user_2", image_type: "PAYMENT_SCREEN", reason: "页面含提现记录与金额信息" },
  ],
  fields: {
    withdraw_status_text: { value: "已到账", status: "CONFIRMED", evidence: "提现记录区显示「已到账」" },
    withdraw_amount: { value: "¥50.00", status: "CONFIRMED", evidence: "金额栏显示 50.00" },
    withdraw_time: { value: null, status: "UNCERTAIN", evidence: "到账时间字段被遮挡，无法识别" },
  },
  review_status: "VAGUE",
  final_reason: "提现记录显示「已到账」且金额明确，但到账时间字段被遮挡无法识别，时间窗口无法校验，转人工确认。",
};

const VERDICT: Record<string, { label: string; cls: string }> = {
  PASS: { label: "通过", cls: "bg-green-100 text-green-700 border-green-200" },
  FAIL: { label: "不通过", cls: "bg-red-100 text-red-700 border-red-200" },
  VAGUE: { label: "存疑", cls: "bg-amber-100 text-amber-700 border-amber-200" },
};

const IMG_TYPE_LABEL: Record<string, string> = {
  REFERENCE_SCREEN: "参考图",
  APP_SCREEN: "应用界面",
  PAYMENT_SCREEN: "支付/提现页",
  UNKNOWN: "未知",
};

function classificationMap(p: ReviewPayload) {
  const m = new Map<string, ImageClassification>();
  for (const c of p.image_classifications) m.set(c.image_id, c);
  return m;
}

async function loadList(): Promise<ReviewList> {
  if (!API_BASE) return MOCK_LIST;
  try {
    const res = await fetch(API_BASE + "/review/list");
    if (!res.ok) throw new Error("HTTP " + res.status);
    return await res.json();
  } catch (e) {
    console.warn("[ReviewPage] loadList failed, fallback to mock", e);
    return MOCK_LIST;
  }
}

async function loadReview(reviewId: string, expectedStatus?: "PASS" | "FAIL" | "VAGUE"): Promise<ReviewPayload> {
  if (!API_BASE) return { ...MOCK_DETAIL, review_id: reviewId, review_status: expectedStatus ?? MOCK_DETAIL.review_status };
  try {
    const res = await fetch(API_BASE + "/review/" + reviewId);
    if (!res.ok) throw new Error("HTTP " + res.status);
    return await res.json();
  } catch (e) {
    console.warn("[ReviewPage] loadReview failed, fallback to mock", e);
    return { ...MOCK_DETAIL, review_id: reviewId, review_status: expectedStatus ?? MOCK_DETAIL.review_status };
  }
}

async function submitResult(reviewId: string, body: Record<string, unknown>) {
  if (!API_BASE) return;
  await fetch(API_BASE + "/review/" + reviewId + "/result", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

type Phase = "list-loading" | "list" | "detail-loading" | "detail" | "done";

export default function ReviewPage() {
  const [searchParams] = useSearchParams();
  const deepLinkId = searchParams.get("review_id") ?? "";

  const [phase, setPhase] = useState<Phase>("list-loading");
  const [list, setList] = useState<ReviewList | null>(null);
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [idx, setIdx] = useState(-1);
  const [payload, setPayload] = useState<ReviewPayload | null>(null);
  const [reviewed, setReviewed] = useState(0);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      if (deepLinkId) {
        const p = await loadReview(deepLinkId);
        if (!alive) return;
        setQueue([{ review_id: p.review_id, task_category: p.task_category, task_application: p.task_application, review_status: p.review_status }]);
        setPayload(p);
        setIdx(0);
        setPhase("detail");
      } else {
        const l = await loadList();
        if (!alive) return;
        setList(l);
        setQueue(l.items);
        setPhase("list");
      }
    })();
    return () => { alive = false; };
  }, [deepLinkId]);

  const classify = useMemo(() => (payload ? classificationMap(payload) : new Map<string, ImageClassification>()), [payload]);

  const goBack = async () => {
    setPhase("list-loading");
    const l = await loadList();
    setList(l);
    setQueue(l.items);
    setPhase("list");
  };

  const startReview = async () => {
    if (queue.length === 0) { setPhase("done"); return; }
    setPhase("detail-loading");
    const item = queue[0];
    const p = await loadReview(item.review_id, item.review_status);
    setPayload(p);
    setIdx(0);
    setReviewed(0);
    setPhase("detail");
  };

  const loadAt = async (i: number) => {
    setPhase("detail-loading");
    const item = queue[i];
    const p = await loadReview(item.review_id, item.review_status);
    setPayload(p);
    setIdx(i);
    setPhase("detail");
  };

  const advance = async () => {
    const next = idx + 1;
    if (next < queue.length) {
      await loadAt(next);
    } else {
      setPhase("done");
    }
  };

  const doJudge = async (result: "PASS" | "FAIL", note?: string) => {
    setSubmitting(true);
    try {
      await submitResult(payload!.review_id, { review_status: result, final_reason: note ?? "" });
      if (result === "PASS") toast.success("已通过 · 自动跳下一单");
      else toast.success("已否决 · 自动跳下一单");
      setReviewed((r) => r + 1);
      await advance();
    } catch {
      toast.error("提交失败，请重试");
    } finally {
      setSubmitting(false);
    }
  };

  const onPass = () => doJudge("PASS");

  const onReject = () => {
    if (!reason.trim()) { toast.error("请填写否决原因"); return; }
    setRejectOpen(false);
    const r = reason.trim();
    setReason("");
    doJudge("FAIL", r);
  };

  // ---- 队列视图 ----
  if (phase === "list-loading") {
    return <Center><Spinner /><span className="text-sm">正在加载待审队列…</span></Center>;
  }

  if (phase === "list" && list) {
    return (
      <div className="min-h-screen bg-muted/40">
        <div className="mx-auto flex min-h-screen max-w-md flex-col">
          <header className="sticky top-0 z-10 border-b bg-background px-4 py-3">
            <div className="text-sm font-semibold">待审工单队列</div>
            <div className="mt-0.5 text-xs text-muted-foreground">今日待审 {list.total} 单 · 最近更新 {list.updated_at}</div>
          </header>
          <main className="flex-1 p-3 pb-24">
            <div className="mb-3 grid grid-cols-3 gap-2">
              <StatCard label="通过" value={list.counts.PASS} cls="text-green-700 bg-green-50 border-green-200" />
              <StatCard label="不通过" value={list.counts.FAIL} cls="text-red-700 bg-red-50 border-red-200" />
              <StatCard label="存疑" value={list.counts.VAGUE} cls="text-amber-700 bg-amber-50 border-amber-200" />
            </div>
            <div className="space-y-2">
              {list.items.map((it) => {
                const v = VERDICT[it.review_status] ?? VERDICT.VAGUE;
                return (
                  <div key={it.review_id} className="rounded-lg border bg-card p-3">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-sm font-semibold">{it.review_id}</span>
                      <span className={cn("ml-auto rounded-md border px-2 py-0.5 text-xs font-semibold", v.cls)}>{v.label}</span>
                    </div>
                    <div className="mt-1 text-xs text-muted-foreground">{it.task_category} · {it.task_application}</div>
                  </div>
                );
              })}
            </div>
          </main>
          <footer className="fixed inset-x-0 bottom-0 z-10 mx-auto max-w-md border-t bg-background p-3">
            <Button className="w-full" onClick={startReview}>开始审核（{list.items.length} 单）</Button>
          </footer>
        </div>
      </div>
    );
  }

  // ---- 审完视图 ----
  if (phase === "done") {
    return (
      <Center>
        <div className="text-4xl">✅</div>
        <div className="text-lg font-semibold">今日已审完</div>
        <div className="text-sm text-muted-foreground">本次共审核 {reviewed} 单，暂无待审工单</div>
        <Button variant="outline" className="mt-2" onClick={goBack}>返回队列</Button>
      </Center>
    );
  }

  // ---- 详情视图 ----
  if (phase === "detail-loading" || !payload) {
    return <Center><Spinner /><span className="text-sm">正在加载工单…</span></Center>;
  }

  const verdict = VERDICT[payload.review_status] ?? VERDICT.VAGUE;
  const progress = queue.length > 0 ? (idx + 1) + " / " + queue.length : "1 / 1";

  const renderImageGroup = (title: string, images: ReviewImage[]) => (
    <div className="mb-4">
      <div className="mb-2 flex items-center gap-2 text-sm font-semibold">
        {title}
        <span className="text-xs font-normal text-muted-foreground">{images.length} 张</span>
      </div>
      <div className="flex gap-3 overflow-x-auto pb-1">
        {images.map((im) => {
          const c = classify.get(im.image_id);
          return (
            <div key={im.image_id} className="w-40 shrink-0 overflow-hidden rounded-lg border bg-card">
              <div className="flex aspect-[3/4] items-center justify-center bg-muted">
                {im.url ? (
                  <img src={im.url} alt={im.image_id} className="h-full w-full object-cover" />
                ) : (
                  <span className="text-xs text-muted-foreground">{im.image_id}</span>
                )}
              </div>
              <div className="p-2">
                <div className="text-xs font-semibold text-primary">{IMG_TYPE_LABEL[c?.image_type ?? ""] ?? c?.image_type ?? "—"}</div>
                <div className="mt-0.5 line-clamp-2 text-[11px] leading-tight text-muted-foreground">{c?.reason ?? ""}</div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-muted/40">
      <div className="mx-auto flex min-h-screen max-w-md flex-col">
        <header className="sticky top-0 z-10 relative flex items-center border-b bg-background px-3 py-3">
          <button onClick={goBack} className="flex items-center gap-1 text-sm font-medium text-muted-foreground">
            <span className="text-lg leading-none">‹</span> 返回
          </button>
          <div className="absolute left-1/2 -translate-x-1/2 text-sm font-semibold">{progress}</div>
          <div className="ml-auto font-mono text-xs text-muted-foreground">{payload.review_id}</div>
        </header>

        <main className="flex-1 space-y-3 p-3 pb-24">
          <div>
            <div className="mb-1 text-xs font-semibold text-muted-foreground">AI审核建议</div>
            <div className={cn("flex items-start gap-3 rounded-lg border p-3", verdict.cls)}>
              <span className="text-2xl font-extrabold">{payload.review_status}</span>
              <p className="text-sm leading-snug text-foreground/80">{payload.final_reason}</p>
            </div>
          </div>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">工单信息</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              <InfoRow k="任务类型" v={payload.task_category} />
              <InfoRow k="应用 / 包名" v={payload.task_application} />
              <InfoRow k="规则版本" v={payload.rule_version} />
              <InfoRow k="上传时间" v={payload.upload_time} />
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-3">
              {renderImageGroup("参考图", payload.reference_images)}
              {renderImageGroup("用户图", payload.user_images)}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">AI 提取证据</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {Object.entries(payload.fields).map(([name, f]) => {
                const unc = f.status === "UNCERTAIN";
                return (
                  <div key={name} className={cn("rounded-lg border p-2.5", unc ? "border-amber-300 border-l-4 bg-amber-50" : "border-border bg-card")}>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-semibold">{name}</span>
                      <Badge variant="outline" className={unc ? "border-amber-300 text-amber-700" : "border-green-200 text-green-700"}>
                        {f.status}
                      </Badge>
                    </div>
                    <div className={cn("mt-1 text-sm font-bold", f.value === null && "italic text-muted-foreground")}>
                      {f.value === null ? "null" : String(f.value)}
                    </div>
                    <div className="mt-0.5 text-[11px] text-muted-foreground">
                      <span className="font-medium">evidence：</span>{f.evidence}
                    </div>
                  </div>
                );
              })}
            </CardContent>
          </Card>
        </main>

        <footer className="fixed inset-x-0 bottom-0 z-10 mx-auto max-w-md border-t bg-background p-3">
          <div className="mb-2 text-center text-xs text-muted-foreground">最终确认审核状态</div>
          <div className="flex gap-2">
            <Button variant="destructive" className="flex-1" onClick={() => setRejectOpen(true)} disabled={submitting}>否决</Button>
            <Button className="flex-[1.3] bg-green-600 hover:bg-green-700" onClick={onPass} disabled={submitting}>通过</Button>
          </div>
        </footer>
      </div>

      <Sheet open={rejectOpen} onOpenChange={setRejectOpen}>
        <SheetContent side="bottom">
          <SheetHeader>
            <SheetTitle>否决原因</SheetTitle>
            <SheetDescription>否决后将以 FAIL 回写平台，原因必填留痕</SheetDescription>
          </SheetHeader>
          <div className="mt-3 space-y-3">
            <Textarea placeholder="填写否决依据，例如：用户截图疑似套用参考案例图…" value={reason} onChange={(e) => setReason(e.target.value)} />
            <Button variant="destructive" className="w-full" onClick={onReject}>确认否决</Button>
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}

function Center({ children }: { children: React.ReactNode }) {
  return <div className="flex min-h-screen flex-col items-center justify-center gap-3 text-muted-foreground">{children}</div>;
}

function StatCard({ label, value, cls }: { label: string; value: number; cls: string }) {
  return (
    <div className={cn("rounded-lg border p-3 text-center", cls)}>
      <div className="text-2xl font-bold">{value}</div>
      <div className="text-xs">{label}</div>
    </div>
  );
}

function InfoRow({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex items-start justify-between border-b border-dashed pb-1.5 last:border-0 last:pb-0">
      <span className="shrink-0 text-muted-foreground">{k}</span>
      <span className="text-right font-medium break-all">{v}</span>
    </div>
  );
}
