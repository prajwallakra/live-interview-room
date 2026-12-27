import { Schema, model, type Document } from "mongoose";

export type AuthProvider = "local" | "google";

export interface UserDocument extends Document {
  name: string;
  email: string;
  passwordHash?: string;
  googleId?: string;
  emailVerified: boolean;
  authProviders: AuthProvider[];
  createdAt: Date;
  updatedAt: Date;
}

const userSchema = new Schema<UserDocument>(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    passwordHash: {
      type: String,
      required: false,
      select: false,
    },
    googleId: {
      type: String,
      required: false,
      unique: true,
      sparse: true,
    },
    emailVerified: {
      type: Boolean,
      default: false,
    },
    authProviders: {
      type: [String],
      enum: ["local", "google"],
      required: true,
      validate: {
        validator: (providers: AuthProvider[]) => providers.length > 0,
        message: "At least one authentication provider is required.",
      },
    },
  },
  { timestamps: true },
);

const User = model<UserDocument>("User", userSchema);

export default User;
