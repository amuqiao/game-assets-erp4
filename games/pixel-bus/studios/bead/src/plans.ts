import { type Draft, drafts, removeDraft, saveDraft } from "./drafts.ts";
import { el, input, showError } from "./library.ts";

export function framePlans(
  current: () => Draft,
  snapshot: () => NonNullable<Draft["snapshot"]>,
  restore: (draft: Draft) => void,
) {
  const dialog = el("planDialog") as HTMLDialogElement,
    list = el("snapshots");
  const pin = input("pinFrame"),
    plans = el("plans");
  function label() {
    plans.textContent = list.childElementCount ? `对比方案 (${list.childElementCount})` : "对比取景方案";
    el("planEmpty").hidden = !!list.childElementCount;
  }
  async function refresh() {
    const data = await drafts();
    list.replaceChildren();
    for (const d of data) {
      const { snapshot, ...original } = d;
      if (!snapshot) continue;
      const card = document.createElement("article"),
        img = new Image(),
        title = document.createElement("strong"),
        params = document.createElement("small"),
        stats = document.createElement("small"),
        actions = document.createElement("div"),
        use = document.createElement("button"),
        del = document.createElement("button");
      img.src = snapshot.image;
      title.textContent = d.title || d.asset.title;
      params.textContent = `${d.params.size.slice(1)} · X ${d.params.x} Y ${d.params.y} · ${d.edits.length} 格修改`;
      stats.textContent = `${snapshot.admitted ? "通过准入" : "未通过"} · ${snapshot.colors} 色 · ${snapshot.beads} 格`;
      use.textContent = "使用副本";
      use.onclick = () => {
        dialog.close();
        restore({ ...original, id: crypto.randomUUID() });
      };
      del.textContent = "移除";
      del.onclick = async () => {
        if (!window.confirm("从本机移除此取景方案？不会删除草稿和原图。")) return;
        try {
          await removeDraft(d.id);
          card.remove();
          label();
        } catch (e) {
          dialog.close();
          showError(e);
        }
      };
      actions.append(use, del);
      card.append(img, title, params, stats, actions);
      list.append(card);
    }
    label();
  }
  plans.onclick = async () => {
    try {
      await refresh();
      dialog.showModal();
    } catch (e) {
      showError(e);
    }
  };
  pin.onclick = async () => {
    const result = el("result") as HTMLCanvasElement;
    if (result.hidden) return;
    pin.disabled = true;
    try {
      const draft = current();
      await saveDraft({
        ...draft,
        id: crypto.randomUUID(),
        snapshot: snapshot(),
      });
      await refresh();
      el("saved").textContent = "方案已暂存本机";
    } catch (e) {
      showError(e);
    } finally {
      pin.disabled = result.hidden;
    }
  };
}
