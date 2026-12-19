import { db } from "./supabase";

export const PAY_AUTO_KEY = "pay_auto_remind";

/** Read one switch. Returns null when it was never set (or the table is not there yet: callers then use their default). */
export async function getSetting(key: string): Promise<string | null> {
  const { data, error } = await db().from("app_settings").select("value").eq("key", key).maybeSingle();
  if (error) throw new Error(error.message);
  return (data as { value: string } | null)?.value ?? null;
}

export async function setSetting(key: string, value: string): Promise<{ message: string } | null> {
  const { error } = await db().from("app_settings").upsert({ key, value, updated_at: new Date().toISOString() }, { onConflict: "key" });
  return error;
}

/**
 * Is the automatic evening payment reminder on? Default ON. The cook turns it off in Settings; the env var
 * PAY_AUTO_REMIND=0 is an emergency off-switch that always wins.
 */
export async function payAutoEnabled(): Promise<boolean> {
  if ((process.env.PAY_AUTO_REMIND ?? "").trim() === "0") return false;
  try {
    return (await getSetting(PAY_AUTO_KEY)) !== "off";
  } catch {
    return true; // table missing / unreadable: keep the default rather than silently stopping
  }
}