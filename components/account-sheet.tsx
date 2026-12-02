"use client";

export function AccountSheet({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  return (
    <div className={`account-layer${open ? " open" : ""}`} aria-hidden={!open}>
      <button type="button" className="account-scrim" aria-label="关闭账号与设置" onClick={onClose} />
      <aside className="account-sheet" aria-label="账号与设置">
        <header className="account-head">
          <h2>账号与设置</h2>
          <button type="button" className="account-close" onClick={onClose}>
            关闭
          </button>
        </header>
        <section>
          <p className="account-name">未登录</p>
          <p className="account-hint">登录后可以同步听过的内容和学习进度。这一页先占住经典的个人副页面位置。</p>
        </section>
        <ul className="account-list">
          <li>
            <span>播放</span>
            <span>进入卡片自动播放</span>
          </li>
          <li>
            <span>卡片模板</span>
            <span>从模板地址加载后填入卡片数据</span>
          </li>
          <li>
            <span>关于</span>
            <span>ListenFeed</span>
          </li>
        </ul>
      </aside>
    </div>
  );
}
