// Form helpers shared by pages.
import type { FormInstance } from "antd";

/**
 * The form's values when every field passes; undefined when one does not — the form already shows its message by the
 * field (antd's documented `validateFields` pattern), so there is nothing more to report.
 */
export async function validValues<T>(form: FormInstance<T>): Promise<T | undefined> {
  try {
    return await form.validateFields();
  } catch {
    return undefined;
  }
}
