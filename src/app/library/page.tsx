"use client";
import Link from "next/link";
import { useLiveQuery } from "dexie-react-hooks";
import { useMemo, useState } from "react";
import { db, removeHistory, upsertHistory, type HistoryEntry } from "@/lib/db";
import { useAppStore } from "@/lib/store";
import { SmartImage } from "@/components/smart-image";
import { Icon } from "@/components/icon";
import { buildHistoryWatchUrl, historyPlaybackState } from '@/lib/history';
import { useToast } from '@/components/toast';
export default function LibraryPage() {
  const { toast } = useToast();
  const history = useLiveQuery(() =>
    db.history.orderBy("timestamp").reverse().toArray(),
  );
  const [query, setQuery] = useState("");
  const [count, setCount] = useState(24);
  const mode = useAppStore((s) => s.imageProxyMode);
  const customProxy = useAppStore((s) => s.customImageProxy);
  const keyword = query.trim().toLocaleLowerCase();
  const rows = useMemo(() => history?.filter((h) =>
    h.title.toLocaleLowerCase().includes(keyword),
  ), [history, keyword]);
  const changeQuery = (value: string) => { setQuery(value); setCount(24); };
  const remove = (entry: HistoryEntry) => {
    void removeHistory(entry.sourceKey, entry.vodId).then(() => toast('已移除观看记录', 'info', {
      action: { label: '撤销', onClick: () => {
        void upsertHistory(entry).catch(() => toast('恢复失败，请重试', 'error'));
      } },
    })).catch(() => toast('移除失败，请重试', 'error'));
  };
  return (
    <main className="haru-page">
      <p className="haru-eyebrow">PICK UP WHERE YOU LEFT OFF</p>
      <h1>观看记录</h1>
      <p className="haru-page-description">
        每个故事，都可以从上次停下的地方继续。
      </p>
      <div className="haru-library-toolbar">
        <span role="status">{keyword ? `${rows?.length ?? 0} 部匹配 · ` : ''}{history?.length ?? 0} 部影片</span>
        <input
          className="input"
          aria-label="筛选观看记录"
          placeholder="查找观看记录"
          value={query}
          onChange={(e) => changeQuery(e.target.value)}
        />
      </div>
      {history === undefined ? (
        <p role="status">正在读取观看记录…</p>
      ) : rows?.length === 0 ? (
        <div className="haru-empty">
          <Icon name="clock" className="w-10 h-10" />
          <h2>{keyword ? "没有匹配的记录" : "故事，从这里开始"}</h2>
          <p>
            {keyword
              ? "换一个关键词试试。"
              : "看过的影片和播放进度会保存在这里。"}
          </p>
          {keyword ? <button className="btn-primary" onClick={() => changeQuery('')}>清除筛选</button> : (
            <Link href="/" className="btn-primary">去探索影片</Link>
          )}
        </div>
      ) : (
        <div className="haru-library-grid">
          {rows?.slice(0, count).map((h) => {
            const progress = historyPlaybackState(h);
            return (
            <article className="haru-library-card" key={h.id}>
              <Link
                href={buildHistoryWatchUrl(h)}
              >
                <div className="haru-library-poster">
                  <Icon name="home" className="w-10 h-10 absolute inset-0 m-auto text-faint" />
                  {h.pic && (
                    <SmartImage
                      url={h.pic}
                      mode={mode}
                      customProxy={customProxy}
                      alt={h.title}
                      className="relative w-full h-full object-cover"
                    />
                  )}
                  <span className="haru-resume-label">▷ 继续观看</span>
                </div>
                <h2>{h.title}</h2>
                <p>
                  第 {h.episodeIndex + 1} 集 · {progress.completed ? '已看完' : `已观看 ${Math.floor(progress.position / 60)} 分钟${progress.percent === null ? ' · 总时长未知' : ''}`}
                </p>
                <progress aria-label={`${h.title}${progress.percent === null ? '总时长未知' : '观看进度'}`} value={progress.percent ?? 0} max={100} />
              </Link>
              <button
                className="haru-remove"
                title="移除此记录"
                aria-label={`移除${h.title}的观看记录`}
                onClick={() => remove(h)}
              >
                <Icon name="close" className="w-4 h-4" />
              </button>
            </article>
          ); })}
        </div>
      )}
      {rows && rows.length > count && (
        <div className="discovery-load-more">
          <button className="discovery-button secondary" onClick={() => setCount((value) => value + 24)}>
            加载更多记录（还有 {rows.length - count} 部）
          </button>
        </div>
      )}
    </main>
  );
}
