import type { Request, Response } from "express";
import { z } from "zod";

import {
  EmailNotVerifiedError,
  GoogleAuthConfigurationError,
  GoogleEmailUnverifiedError,
  InvalidGoogleTokenError,
  EmailAlreadyRegisteredError,
  InvalidCredentialsError,
  loginInputSchema,
  loginUser,
  loginWithGoogle,
  registerUser,
  registrationInputSchema,
} from "../services/auth.service.js";
import User from "../models/user.model.js";
import { sendEmailVerificationOtp } from "../services/email.service.js";
import {
  discardUndeliveredEmailVerificationOtp,
  generateEmailVerificationOtp,
  resendEmailVerificationOtp,
  verifyEmailVerificationOtp,
} from "../services/otp.service.js";

const emailInputSchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email address."),
});

const verificationInputSchema = emailInputSchema.extend({
  otp: z.string().regex(/^\d{6}$/, "OTP must be a 6-digit code."),
});

const validationErrorResponse = (
  res: Response,
  issues: readonly z.core.$ZodIssue[],
): void => {
  res.status(400).json({
    success: false,
    message: "Request input is invalid.",
    errors: issues.map((issue) => ({
      field: issue.path.join("."),
      message: issue.message,
    })),
  });
};

export const register = async (req: Request, res: Response): Promise<void> => {
  const input = registrationInputSchema.safeParse(req.body);

  if (!input.success) {
    res.status(400).json({
      success: false,
      message: "Registration input is invalid.",
      errors: input.error.issues.map((issue) => ({
        field: issue.path.join("."),
        message: issue.message,
      })),
    });
    return;
  }

  try {
    const user = await registerUser(input.data);

    try {
      const generated = await generateEmailVerificationOtp(user.email);
      try {
        await sendEmailVerificationOtp(user.email, generated.otp);
      } catch (error) {
        await discardUndeliveredEmailVerificationOtp(user.email, generated.otp);
        const reason = error instanceof Error ? error.message : "Email provider request failed.";
        throw new Error(reason);
      }
    } catch (error) {
      const detail = error instanceof Error ? error.message : "Check the email provider configuration.";
      res.status(503).json({
        success: false,
        message: `Account created, but verification email delivery failed. ${detail} You can request another code from the verification page.`,
      });
      return;
    }

    res.status(201).json({
      success: true,
      message: "Registration successful. Email verification is required.",
      data: {
        user,
        emailVerificationRequired: true,
      },
    });
  } catch (error) {
    if (error instanceof EmailAlreadyRegisteredError) {
      res.status(409).json({
        success: false,
        message: error.message,
      });
      return;
    }

    res.status(500).json({
      success: false,
      message: "Registration could not be completed.",
    });
  }
};

export const login = async (req: Request, res: Response): Promise<void> => {
  const input = loginInputSchema.safeParse(req.body);
  if (!input.success) {
    res.status(400).json({
      success: false,
      message: "Login input is invalid.",
      errors: input.error.issues.map((issue) => ({
        field: issue.path.join("."),
        message: issue.message,
      })),
    });
    return;
  }

  try {
    const result = await loginUser(input.data);
    res.status(200).json({
      success: true,
      message: "Login successful.",
      data: result,
    });
  } catch (error) {
    if (error instanceof InvalidCredentialsError) {
      res.status(401).json({
        success: false,
        message: "Invalid email or password",
      });
      return;
    }
    if (error instanceof EmailNotVerifiedError) {
      res.status(403).json({
        success: false,
        message: error.message,
      });
      return;
    }

    res.status(500).json({
      success: false,
      message: "Login could not be completed.",
    });
  }
};

export const googleLogin = async (req: Request, res: Response): Promise<void> => {
  const input = z.object({ idToken: z.string().min(1).max(8192) }).safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ success: false, message: "A valid Google ID token is required." });
    return;
  }
  try {
    const result = await loginWithGoogle(input.data);
    res.status(200).json({ success: true, message: "Login successful.", data: result });
  } catch (error) {
    if (error instanceof GoogleAuthConfigurationError) {
      res.status(503).json({ success: false, message: error.message });
    } else if (error instanceof GoogleEmailUnverifiedError) {
      res.status(403).json({ success: false, message: error.message });
    } else if (error instanceof InvalidGoogleTokenError) {
      res.status(401).json({ success: false, message: "Google sign-in could not be verified." });
    } else {
      res.status(500).json({ success: false, message: "Google sign-in could not be completed." });
    }
  }
};

export const getMe = async (req: Request, res: Response): Promise<void> => {
  if (!req.authUserId) {
    res.status(401).json({ success: false, message: "Authentication required." });
    return;
  }

  try {
    const user = await User.findById(req.authUserId).select("name email emailVerified");
    if (!user) {
      res.status(404).json({ success: false, message: "User not found." });
      return;
    }

    res.status(200).json({
      success: true,
      data: {
        id: user._id.toString(),
        name: user.name,
        email: user.email,
        emailVerified: user.emailVerified,
      },
    });
  } catch {
    res.status(500).json({
      success: false,
      message: "Authenticated user could not be loaded.",
    });
  }
};

export const verifyOtp = async (req: Request, res: Response): Promise<void> => {
  const input = verificationInputSchema.safeParse(req.body);
  if (!input.success) {
    validationErrorResponse(res, input.error.issues);
    return;
  }

  try {
    const user = await User.findOne({ email: input.data.email }).select("emailVerified");
    if (!user) {
      res.status(404).json({ success: false, message: "User not found." });
      return;
    }

    const result = await verifyEmailVerificationOtp(input.data.email, input.data.otp);
    if (result.status !== "verified") {
      const responses = {
        invalid: { status: 400, message: "The verification code is invalid." },
        expired: { status: 410, message: "The verification code has expired." },
        consumed: { status: 409, message: "The verification code has already been used." },
        locked: { status: 429, message: "Too many attempts. Request a new verification code." },
        malformed: { status: 500, message: "Email verification could not be completed." },
        not_found: { status: 400, message: "No active verification code was found." },
      } as const;
      const response = responses[result.status];
      res.status(response.status).json({ success: false, message: response.message });
      return;
    }

    await User.updateOne(
      { _id: user._id },
      { $set: { emailVerified: true } },
    );

    res.status(200).json({
      success: true,
      message: "Email verified successfully.",
      data: { emailVerified: true },
    });
  }catch (error) {
    console.error("OTP verification error:", error);

    res.status(500).json({
      success: false,
      message: "Email verification could not be completed.",
    });
  }
};

export const resendOtp = async (req: Request, res: Response): Promise<void> => {
  const input = emailInputSchema.safeParse(req.body);
  if (!input.success) {
    validationErrorResponse(res, input.error.issues);
    return;
  }

  try {
    const user = await User.findOne({ email: input.data.email }).select("emailVerified");
    if (!user) {
      res.status(404).json({ success: false, message: "User not found." });
      return;
    }
    if (user.emailVerified) {
      res.status(409).json({ success: false, message: "Email is already verified." });
      return;
    }

    const result = await resendEmailVerificationOtp(input.data.email);
    if (result.status === "cooldown") {
      res.status(429).json({
        success: false,
        message: "Please wait before requesting another verification code.",
        retryAfterSeconds: result.retryAfterSeconds,
      });
      return;
    }

    try {
      await sendEmailVerificationOtp(input.data.email, result.generated.otp);
    } catch {
      await discardUndeliveredEmailVerificationOtp(input.data.email, result.generated.otp);
      res.status(503).json({
        success: false,
        message: "The verification email could not be sent. You can request another code now.",
      });
      return;
    }

    res.status(200).json({
      success: true,
      message: "A new verification code has been sent.",
    });
  } catch {
    res.status(500).json({
      success: false,
      message: "A verification code could not be generated.",
    });
  }
};
