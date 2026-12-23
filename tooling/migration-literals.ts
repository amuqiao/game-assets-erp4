// 迁移 SQL 的结构检查（ADR-0016 §3，ADR-0043 §8）：平台迁移只改结构和平台语义，不写具体游戏；游戏数据的修正走游戏声明
// 的升级步骤。这里按文本找出「拿字符串字面量去比较或赋值给游戏命名的列」：`game_id`、`exporter`、`type`、`format`。
// 先去掉注释与字符串里的内容无法区分字面量本身，所以只看「列名与字面量紧挨着」的几种写法，检查逐行报告违规的语句。

export const GAME_NAMED_COLUMNS = ["game_id", "exporter", "type", "format"] as const;

const COLUMN = `(?:[A-Za-z_][A-Za-z0-9_]*\\.)?"?(?:${GAME_NAMED_COLUMNS.join("|")})"?`;
const LITERAL = `'(?:[^']|'')*'`;

/** 比较、赋值、IN 列表、反向比较与 `'字面量' AS 列` 五种写法。 */
const PATTERNS: readonly RegExp[] = [
  new RegExp(`(?<![A-Za-z0-9_])${COLUMN}\\s*(?:=|<>|!=|~~\\*?|!~~\\*?)\\s*(?:\\(\\s*)?${LITERAL}`, "i"),
  new RegExp(`(?<![A-Za-z0-9_])${COLUMN}\\s+(?:NOT\\s+)?(?:IN\\s*\\(|LIKE\\s|ILIKE\\s)\\s*${LITERAL}`, "i"),
  new RegExp(`${LITERAL}\\s*(?:=|<>|!=)\\s*(?:\\(\\s*)?${COLUMN}(?![A-Za-z0-9_])`, "i"),
  new RegExp(`${LITERAL}\\s+AS\\s+${COLUMN}(?![A-Za-z0-9_])`, "i"),
  // INSERT ... (cols) VALUES ('lit', ...) 里按位置对应的列：只处理单行 VALUES 的常见写法。
  /\(([^()]*)\)\s*VALUES\s*\(((?:[^()]|\([^()]*\))*)\)/i,
];

/** 去掉 `--` 行注释与 `/* *​/` 块注释；字符串里的 `--` 不当注释（按引号状态扫描）。 */
export function stripComments(sql: string): string {
  let out = "";
  let i = 0;
  let quote: "'" | '"' | null = null;
  while (i < sql.length) {
    const c = sql[i] as string;
    const next = sql[i + 1];
    if (quote !== null) {
      out += c;
      if (c === quote) quote = null;
      i++;
    } else if (c === "'" || c === '"') {
      quote = c;
      out += c;
      i++;
    } else if (c === "-" && next === "-") {
      while (i < sql.length && sql[i] !== "\n") i++;
    } else if (c === "/" && next === "*") {
      const end = sql.indexOf("*/", i + 2);
      i = end === -1 ? sql.length : end + 2;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

const columnName = (raw: string) => raw.trim().replaceAll('"', "").split(".").at(-1)?.toLowerCase() ?? "";

/** 顶层逗号切分（括号里的逗号不算）。 */
function topLevel(list: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const c of list) {
    if (c === "(") depth++;
    if (c === ")") depth--;
    if (c === "," && depth === 0) {
      parts.push(current);
      current = "";
    } else current += c;
  }
  return [...parts, current];
}

function insertViolation(match: RegExpExecArray): boolean {
  const columns = (match[1] ?? "").split(",").map(columnName);
  const values = topLevel(match[2] ?? "").map((v) => v.trim());
  return columns.some(
    (c, index) => (GAME_NAMED_COLUMNS as readonly string[]).includes(c) && values[index]?.startsWith("'"),
  );
}

/** 违规的语句（按 `;` 切分、压成一行）；没有违规返回空数组。 */
export function gameLiteralViolations(sql: string): string[] {
  const statements = stripComments(sql)
    .split(";")
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter((s) => s.length > 0);
  return statements.filter((statement) =>
    PATTERNS.some((pattern, index) => {
      if (index < PATTERNS.length - 1) return pattern.test(statement);
      const found = pattern.exec(statement);
      return found !== null && insertViolation(found);
    }),
  );
}
