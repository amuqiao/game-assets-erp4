// The difference classification (ADR-0043 §3): every row of the table has a case; a field no rule knows is IMPACT.
import { expect, test } from "vitest";
import { diffDeclarations } from "../../application/diff.ts";
import { productDeclarationView } from "../../application/projection.ts";
import type { Decl } from "../../contract/schemas.ts";
import { album, sticker } from "../fixtures/registry.ts";

const base = (): Decl => structuredClone(productDeclarationView(album));
const withSource = (): Decl => ({
  ...base(),
  sources: [
    {
      role: "cover",
      title: "封面",
      product_id: "sticker",
      required: true,
      many: { min: 1, max: 3 },
      required_on_restore: false,
      propagate: false,
      reference: false,
    },
  ],
});
const first = (d: Decl) => d.sources[0] as Decl["sources"][number];
const stickerBase = (): Decl => structuredClone(productDeclarationView(sticker));
const attr = (decl: Decl, name: string) => decl.attributes.find((a) => a.name === name) as Decl["attributes"][number];

/** The categories diffing `before` into `after` yields (sorted, unique). */
function categories(before: Decl, after: Decl): string[] {
  return [...new Set(diffDeclarations(before, after).map((c) => c.category))].sort();
}
const lossless = (before: Decl, after: Decl) => expect(categories(before, after)).toEqual(["LOSSLESS"]);
const impact = (before: Decl, after: Decl) => expect(categories(before, after)).toContain("IMPACT");
const edit = (decl: Decl, fn: (d: Decl) => void): Decl => {
  const copy = structuredClone(decl);
  fn(copy);
  return copy;
};

test("no difference yields no change", () => {
  expect(diffDeclarations(base(), base())).toEqual([]);
});

test("lossless: names, descriptions, key, appearance, summary, importable", () => {
  lossless(
    stickerBase(),
    edit(stickerBase(), (d) => {
      d.title = "新名";
    }),
  );
  lossless(
    stickerBase(),
    edit(stickerBase(), (d) => {
      d.description = "说明";
    }),
  );
  lossless(
    stickerBase(),
    edit(stickerBase(), (d) => {
      attr(d, "name").title = "新标题";
    }),
  );
  lossless(
    stickerBase(),
    edit(stickerBase(), (d) => {
      attr(d, "size").description = "说明";
    }),
  );
  lossless(
    stickerBase(),
    edit(stickerBase(), (d) => {
      attr(d, "size").key = true;
    }),
  );
  lossless(
    stickerBase(),
    edit(stickerBase(), (d) => {
      d.appearance = { icon: "STAR", color: "CYAN" };
    }),
  );
  lossless(
    stickerBase(),
    edit(stickerBase(), (d) => {
      d.summary_attributes = null;
    }),
  );
  lossless(
    stickerBase(),
    edit(stickerBase(), (d) => {
      d.importable = true;
    }),
  );
});

test("lossless: a new product attribute that is optional, a loosened constraint, an enum value added, required to optional", () => {
  lossless(
    stickerBase(),
    edit(stickerBase(), (d) =>
      d.attributes.push({
        name: "note",
        title: "备注",
        type: "STRING",
        item_type: null,
        constraints: {},
        enum_values: null,
        required: false,
        source: "GIVEN",
        unit: null,
        description: null,
        key: false,
      }),
    ),
  );
  lossless(
    stickerBase(),
    edit(stickerBase(), (d) => {
      attr(d, "size").constraints = { min: -1 };
    }),
  );
  lossless(
    stickerBase(),
    edit(stickerBase(), (d) => {
      attr(d, "size").constraints = {};
    }),
  );
  const capped = edit(stickerBase(), (d) => {
    attr(d, "size").constraints = { min: 0, max: 99 };
  });
  lossless(
    capped,
    edit(capped, (d) => {
      attr(d, "size").constraints = { min: 0, max: 100 };
    }),
  );
  lossless(
    stickerBase(),
    edit(stickerBase(), (d) => {
      attr(d, "size").required = false;
    }),
  );
  const colors = edit(stickerBase(), (d) => {
    Object.assign(attr(d, "name"), { type: "ENUM", enum_values: [{ value: "a", title: "甲" }] });
  });
  lossless(
    colors,
    edit(colors, (d) => void attr(d, "name").enum_values?.push({ value: "b", title: "乙" })),
  );
  lossless(
    colors,
    edit(colors, (d) => {
      attr(d, "name").enum_values = [{ value: "a", title: "甲甲" }];
    }),
  );
});

test("lossless: media added or widened, a new optional source role, a looser source", () => {
  lossless(
    base(),
    edit(base(), (d) => void d.media.content.push("application/x-more")),
  );
  lossless(
    base(),
    edit(base(), (d) => void d.media.report?.push("application/x-more")),
  );
  lossless(
    base(),
    edit(base(), (d) => {
      d.media.max_bytes = 1_000_000_000;
    }),
  );
  const before = edit(base(), (d) => {
    d.media.max_bytes = 10;
  });
  lossless(
    before,
    edit(before, (d) => {
      d.media.max_bytes = 20;
    }),
  );
  lossless(
    withSource(),
    edit(withSource(), (d) =>
      d.sources.push({
        role: "extra",
        title: "附件",
        product_id: "sticker",
        required: false,
        many: null,
        required_on_restore: false,
        propagate: false,
        reference: false,
      }),
    ),
  );
  lossless(
    withSource(),
    edit(withSource(), (d) => {
      first(d).required = false;
    }),
  );
  lossless(
    withSource(),
    edit(withSource(), (d) => {
      first(d).many = { min: 0, max: 5 };
    }),
  );
  lossless(
    withSource(),
    edit(withSource(), (d) => {
      first(d).title = "封面图";
    }),
  );
});

test("impact: attributes removed, retyped, re-sourced, unit changed, made required", () => {
  impact(
    stickerBase(),
    edit(stickerBase(), (d) => void d.attributes.pop()),
  );
  impact(
    stickerBase(),
    edit(stickerBase(), (d) => {
      attr(d, "size").type = "INTEGER";
    }),
  );
  impact(
    stickerBase(),
    edit(stickerBase(), (d) => {
      attr(d, "size").item_type = "INTEGER";
    }),
  );
  impact(
    stickerBase(),
    edit(stickerBase(), (d) => {
      attr(d, "size").source = "GIVEN";
    }),
  );
  impact(
    stickerBase(),
    edit(stickerBase(), (d) => {
      attr(d, "size").unit = "mm";
    }),
  );
  const optional = edit(stickerBase(), (d) => {
    attr(d, "size").required = false;
  });
  impact(optional, stickerBase());
});

test("impact: a tightened constraint, an enum value removed, a new required attribute, a changed title attribute", () => {
  impact(
    stickerBase(),
    edit(stickerBase(), (d) => {
      attr(d, "size").constraints = { min: 1 };
    }),
  );
  impact(
    stickerBase(),
    edit(stickerBase(), (d) => {
      attr(d, "size").constraints = { min: 0, max: 5 };
    }),
  );
  impact(
    stickerBase(),
    edit(stickerBase(), (d) => {
      attr(d, "name").constraints = { max_length: 3 };
    }),
  );
  impact(
    stickerBase(),
    edit(stickerBase(), (d) => {
      attr(d, "name").constraints = { min_items: 1 };
    }),
  );
  const colors = edit(stickerBase(), (d) => {
    Object.assign(attr(d, "name"), {
      type: "ENUM",
      enum_values: [
        { value: "a", title: "甲" },
        { value: "b", title: "乙" },
      ],
    });
  });
  impact(
    colors,
    edit(colors, (d) => void attr(d, "name").enum_values?.pop()),
  );
  impact(
    stickerBase(),
    edit(stickerBase(), (d) =>
      d.attributes.push({
        name: "must",
        title: "必填",
        type: "STRING",
        item_type: null,
        constraints: {},
        enum_values: null,
        required: true,
        source: "GIVEN",
        unit: null,
        description: null,
        key: false,
      }),
    ),
  );
  impact(
    stickerBase(),
    edit(stickerBase(), (d) => {
      d.title_attribute = "size";
    }),
  );
});

test("impact: media types removed, max_bytes smaller, content fields, frames and waveform re-pointed", () => {
  impact(
    base(),
    edit(base(), (d) => {
      d.media.content = ["application/x-other"];
    }),
  );
  impact(
    base(),
    edit(base(), (d) => {
      d.media.report = [];
    }),
  );
  impact(
    base(),
    edit(base(), (d) => {
      d.media.report = null;
    }),
  );
  const big = edit(base(), (d) => {
    d.media.max_bytes = 1000;
  });
  impact(
    big,
    edit(big, (d) => {
      d.media.max_bytes = 10;
    }),
  );
  impact(
    base(),
    edit(base(), (d) => {
      d.media.max_bytes = 1;
    }),
  );
  const fields = edit(base(), (d) => {
    d.media.fields = [{ key: "a", title: "甲" }];
  });
  impact(
    fields,
    edit(fields, (d) => {
      d.media.fields = [{ key: "b", title: "甲" }];
    }),
  );
  impact(
    base(),
    edit(base(), (d) => {
      d.media.frames = { count: "n", labels: null, layers: null, anchors: null };
    }),
  );
  impact(
    base(),
    edit(base(), (d) => {
      d.media.waveform = "peaks";
    }),
  );
  lossless(
    fields,
    edit(fields, (d) => {
      d.media.fields = [{ key: "a", title: "乙" }];
    }),
  );
});

test("impact: source roles removed, re-pointed, made required, narrowed", () => {
  impact(
    withSource(),
    edit(withSource(), (d) => {
      d.sources = [];
    }),
  );
  impact(
    withSource(),
    edit(withSource(), (d) => {
      first(d).product_id = "album";
    }),
  );
  const optional = edit(withSource(), (d) => {
    first(d).required = false;
  });
  impact(optional, withSource());
  impact(
    withSource(),
    edit(withSource(), (d) => {
      first(d).many = { min: 2, max: 3 };
    }),
  );
  impact(
    withSource(),
    edit(withSource(), (d) => {
      first(d).many = { min: 1, max: 2 };
    }),
  );
  impact(
    withSource(),
    edit(withSource(), (d) => {
      first(d).many = null;
    }),
  );
  impact(
    withSource(),
    edit(withSource(), (d) =>
      d.sources.push({
        role: "must",
        title: "必需",
        product_id: "sticker",
        required: true,
        many: null,
        required_on_restore: false,
        propagate: false,
        reference: false,
      }),
    ),
  );
});

test("a changed member no rule knows is IMPACT, at every level", () => {
  const extra = (value: unknown) => (d: Decl) => {
    (d as Record<string, unknown>).future = value;
  };
  impact(base(), edit(base(), extra(1)));
  impact(
    stickerBase(),
    edit(stickerBase(), (d) => {
      (attr(d, "size") as Record<string, unknown>).future = true;
    }),
  );
  impact(
    stickerBase(),
    edit(stickerBase(), (d) => {
      (attr(d, "size").constraints as Record<string, unknown>).step = 2;
    }),
  );
  impact(
    base(),
    edit(base(), (d) => {
      (d.media as Record<string, unknown>).future = [];
    }),
  );
  impact(
    withSource(),
    edit(withSource(), (d) => {
      (d.sources[0] as Record<string, unknown>).future = 1;
    }),
  );
});

test("a reordered list of attributes or roles alone is lossless", () => {
  lossless(
    stickerBase(),
    edit(stickerBase(), (d) => void d.attributes.reverse()),
  );
});

test("propagate, reference and the default ladder only touch later work: lossless", () => {
  lossless(
    withSource(),
    edit(withSource(), (d) => {
      first(d).propagate = true;
    }),
  );
  lossless(
    withSource(),
    edit(withSource(), (d) => {
      first(d).reference = true;
    }),
  );
  const ladder = [{ id: "A", title: "甲", groups: [[{ attribute: "size", op: "RANGE" as const, value: { min: 1 } }]] }];
  const graded = edit(stickerBase(), (d) => {
    d.default_grades = ladder;
  });
  lossless(stickerBase(), graded);
  lossless(
    graded,
    edit(graded, (d) => {
      d.default_grades = [{ id: "A", title: "甲", groups: [[{ attribute: "size", op: "RANGE", value: { min: 2 } }]] }];
    }),
  );
  lossless(
    graded,
    edit(graded, (d) => {
      d.default_grades = null;
    }),
  );
});

test("display-only declarations (description_attribute, media.loop) are lossless", () => {
  const added = edit(base(), (d) => {
    d.description_attribute = "name";
    d.media.loop = "loopable";
  });
  lossless(base(), added);
  lossless(
    added,
    edit(added, (d) => {
      d.description_attribute = "other";
    }),
  );
  lossless(
    added,
    edit(added, (d) => {
      d.media.loop = null;
    }),
  );
  // A declaration stored before these fields existed has no key at all: absent equals null.
  const stored = structuredClone(base()) as Record<string, unknown>;
  delete stored.description_attribute;
  delete (stored.media as Record<string, unknown>).loop;
  expect(diffDeclarations(stored as unknown as Parameters<typeof diffDeclarations>[0], base())).toEqual([]);
});

test("a member of the declaration no rule knows is impact, whichever level it sits on", () => {
  impact(
    stickerBase(),
    edit(stickerBase(), (d) => {
      (d as Record<string, unknown>).future = 1;
    }),
  );
  impact(
    withSource(),
    edit(withSource(), (d) => {
      (first(d) as Record<string, unknown>).future = 1;
    }),
  );
});

test("a member one side does not declare is written as null, so every change is JSON", () => {
  const { description_attribute: _absent, ...older } = { ...base(), description_attribute: undefined } as Record<
    string,
    unknown
  >;
  const changes = diffDeclarations(older as Decl, { ...base(), description_attribute: "title" } as Decl);
  expect(changes.length).toBeGreaterThan(0);
  for (const c of changes) {
    expect(c.before).not.toBeUndefined();
    expect(c.after).not.toBeUndefined();
  }
});
