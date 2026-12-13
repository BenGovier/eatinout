import jwt, { type JwtPayload } from "jsonwebtoken"

type CookieReader = { cookies: { get(name: string): { value: string } | undefined } }

export const ADMIN_AUTH_UNAVAILABLE_MESSAGE = "Unauthorized - Authentication unavailable"

export type AdminAuthResult =
  | { success: true; userId: string; role: "admin"; message?: undefined }
  | { success: false; message: string; userId?: undefined; role?: undefined }

/** The signing secret, or null when it is missing or too short to be safe. There is deliberately no fallback. */
export function getJwtSecret(): string | null {
  const secret = process.env.JWT_SECRET
  return typeof secret === "string" && secret.trim().length >= 16 ? secret : null
}

export async function verifyAdminToken(req: CookieReader): Promise<AdminAuthResult> {
  try {
    const secret = getJwtSecret()
    if (!secret) {
      console.error("Admin auth unavailable: JWT_SECRET is not configured")
      return { success: false, message: ADMIN_AUTH_UNAVAILABLE_MESSAGE }
    }

    const token = req.cookies.get("auth_token")?.value
    if (!token) {
      return { success: false, message: "Unauthorized - No token" }
    }

    let decoded: string | JwtPayload
    try {
      decoded = jwt.verify(token, secret, { algorithms: ["HS256"] })
    } catch {
      return { success: false, message: "Unauthorized - Invalid token" }
    }

    if (typeof decoded !== "object" || decoded === null || decoded.role !== "admin") {
      return { success: false, message: "Unauthorized - Not an admin" }
    }
    const userId = decoded.userId
    if ((typeof userId !== "string" && typeof userId !== "number") || String(userId).length === 0) {
      return { success: false, message: "Unauthorized - Invalid token" }
    }

    return { success: true, userId: String(userId), role: "admin" }
  } catch (error) {
    console.error("Auth verification error:", error instanceof Error ? error.message : "unknown")
    return { success: false, message: "An error occurred" }
  }
}

export async function verifyAdminAuth(req: CookieReader) {
  return await verifyAdminToken(req)
}
