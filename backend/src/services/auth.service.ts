
import bcrypt from "bcrypt";
import jwt, { type SignOptions } from "jsonwebtoken";
import { z } from "zod";

import { getJwtSecret } from "../config/jwt.js";
import User from "../models/user.model.js";

const BCRYPT_SALT_ROUNDS = 12;

export const loginInputSchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email address."),
  password: z.string().min(1, "Password is required."),
});

export type LoginInput = z.infer<typeof loginInputSchema>;

export interface AuthenticatedUser {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
}

export interface LoginResult {
  accessToken: string;
  user: AuthenticatedUser;
}

export class InvalidCredentialsError extends Error {
  constructor() {
    super("Invalid email or password");
    this.name = "InvalidCredentialsError";
  }
}

export class EmailNotVerifiedError extends Error {
  constructor() {
    super("Email verification is required before login.");
    this.name = "EmailNotVerifiedError";
  }
}

export const registrationInputSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Name is required.")
    .max(100, "Name must be at most 100 characters."),

  email: z
    .string()
    .trim()
    .toLowerCase()
    .email("Enter a valid email address."),

  password: z
    .string()
    .min(8, "Password must be at least 8 characters.")
    .max(128, "Password must be at most 128 characters.")
    .refine(
      (password) => Buffer.byteLength(password, "utf8") <= 72,
      "Password is too long.",
    ),
});

export type RegistrationInput = z.infer<typeof registrationInputSchema>;

export interface RegisteredUser {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  createdAt: Date;
}

export class EmailAlreadyRegisteredError extends Error {
  constructor() {
    super("An account with this email already exists.");
    this.name = "EmailAlreadyRegisteredError";
  }
}

const isDuplicateEmailError = (error: unknown): boolean => {
  if (typeof error !== "object" || error === null || !("code" in error)) {
    return false;
  }

  if (error.code !== 11000) {
    return false;
  }

  const keyPattern =
    "keyPattern" in error ? error.keyPattern : undefined;

  const keyValue =
    "keyValue" in error ? error.keyValue : undefined;

  return (
    (typeof keyPattern === "object" &&
      keyPattern !== null &&
      "email" in keyPattern) ||
    (typeof keyValue === "object" &&
      keyValue !== null &&
      "email" in keyValue)
  );
};

/** Validates and creates a local account, returning only safe public user details. */
export const registerUser = async (
  input: unknown,
): Promise<RegisteredUser> => {
  const registration = registrationInputSchema.parse(input);

  const passwordHash = await bcrypt.hash(
    registration.password,
    BCRYPT_SALT_ROUNDS,
  );

  try {
    const user = await User.create({
      name: registration.name,
      email: registration.email,
      passwordHash,
      emailVerified: false,
      authProviders: ["local"],
    });

    return {
      id: user._id.toString(),
      name: user.name,
      email: user.email,
      emailVerified: user.emailVerified,
      createdAt: user.createdAt,
    };
  } catch (error) {
    if (isDuplicateEmailError(error)) {
      throw new EmailAlreadyRegisteredError();
    }

    throw error;
  }
};

const getJwtSigningOptions = (): {
  expiresIn: NonNullable<SignOptions["expiresIn"]>;
} => {
  const expiresIn = process.env.JWT_EXPIRES_IN;

  if (!expiresIn || !/^[1-9]\d*[smhd]$/.test(expiresIn)) {
    throw new Error("JWT_EXPIRES_IN must be a positive duration such as 15m or 1h.");
  }

  return {
    expiresIn: expiresIn as NonNullable<SignOptions["expiresIn"]>,
  };
};

/** Authenticates a verified local user and returns a short-lived access token. */
export const loginUser = async (input: unknown): Promise<LoginResult> => {
  const credentials = loginInputSchema.parse(input);
  const user = await User.findOne({ email: credentials.email }).select("+passwordHash");

  if (!user || typeof user.passwordHash !== "string") {
    throw new InvalidCredentialsError();
  }

  const passwordMatches = await bcrypt.compare(credentials.password, user.passwordHash);
  if (!passwordMatches) {
    throw new InvalidCredentialsError();
  }
  if (!user.emailVerified) {
    throw new EmailNotVerifiedError();
  }

  const { expiresIn } = getJwtSigningOptions();
  const accessToken = jwt.sign(
    { sub: user._id.toString() },
    getJwtSecret(),
    { expiresIn, algorithm: "HS256" },
  );

  return {
    accessToken,
    user: {
      id: user._id.toString(),
      name: user.name,
      email: user.email,
      emailVerified: user.emailVerified,
    },
  };
};
