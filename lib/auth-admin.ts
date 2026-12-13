import jwt from "jsonwebtoken"
import dotenv from "dotenv"

dotenv.config()

export const ADMIN_AUTH_UNAVAILABLE_MESSAGE = "Unauthorized - Admin authentication unavailable"

// Read on every call so a missing secret can never be replaced by a hard-coded default.
function getJwtSecret() {
  const secret = process.env.JWT_SECRET
  if (typeof secret !== "string" || secret.trim() === "") return null
  return secret
}

export async function verifyAdminToken(req) {
  try {
    const jwtSecret = getJwtSecret()
    if (!jwtSecret) {
      console.error("JWT_SECRET is not configured; denying all admin requests")
      return { success: false, message: ADMIN_AUTH_UNAVAILABLE_MESSAGE }
    }

    // Get the token from the cookies
    const token = req.cookies.get("auth_token")?.value

    if (!token) {
      return { success: false, message: "Unauthorized - No token" }
    }

    // Verify the token
    try {
      const decoded = jwt.verify(token, jwtSecret, { algorithms: ["HS256"] })

      // Check if user is an admin
      if (decoded.role !== "admin") {
        return { success: false, message: "Unauthorized - Not an admin" }
      }

      return {
        success: true,
        userId: decoded.userId,
        role: decoded.role,
      }
    } catch (error) {
      console.error("Token verification error:", error)
      return { success: false, message: "Unauthorized - Invalid token" }
    }
  } catch (error) {
    console.error("Auth verification error:", error)
    return { success: false, message: "An error occurred" }
  }
}

export async function verifyAdminAuth(req) {
  return await verifyAdminToken(req)
}

