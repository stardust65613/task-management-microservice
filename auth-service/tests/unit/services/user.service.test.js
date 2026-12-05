
jest.mock("../../../src/repositories/user.repository", () => ({
    findById: jest.fn(),
    updateUser: jest.fn(),
}));

jest.mock("../../../src/rabbitmq/publisher", () => ({
    publish: jest.fn(),
}));

jest.mock("../../../src/rabbitmq/rpcClient", () => ({
    request: jest.fn(),
}));

jest.mock("bcrypt", () => ({
    hash: jest.fn(),
    compare: jest.fn(),
}));

const userRepository = require("../../../src/repositories/user.repository");
const bcrypt = require("bcrypt");
const userService = require("../../../src/services/user.service");

describe("UserService Unit Test", () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    describe("ChangePassword", () => {
        const userId = 1;

        const passwordData = {
            currentPassword: "OldPassword@123",
            newPassword: "NewPassword@123",
        };

        const mockUser = {
            id: userId,
            password: "hashed-old-password",
        };

        it("should throw error when user id is missing", async () => {
            await expect(
                userService.ChangePassword(null, passwordData)
            ).rejects.toThrow("User id is required");

            expect(userRepository.findById).not.toHaveBeenCalled();
        });

        it("should throw error when password data is missing", async () => {
            await expect(
                userService.ChangePassword(userId, null)
            ).rejects.toThrow("Password data is required");

            expect(userRepository.findById).not.toHaveBeenCalled();
        });

        it("should throw error when current password is missing", async () => {
            await expect(
                userService.ChangePassword(userId, {
                    newPassword: passwordData.newPassword,
                })
            ).rejects.toThrow(
                "Current password and new password are required"
            );

            expect(userRepository.findById).not.toHaveBeenCalled();
        });

        it("should throw error when new password is missing", async () => {
            await expect(
                userService.ChangePassword(userId, {
                    currentPassword: passwordData.currentPassword,
                })
            ).rejects.toThrow(
                "Current password and new password are required"
            );

            expect(userRepository.findById).not.toHaveBeenCalled();
        });

        it("should reject password shorter than 8 characters", async () => {
            await expect(
                userService.ChangePassword(userId, {
                    ...passwordData,
                    newPassword: "Ab@123",
                })
            ).rejects.toThrow(
                "Password must be at least 8 characters"
            );

            expect(userRepository.findById).not.toHaveBeenCalled();
        });

        it("should reject password without uppercase letter", async () => {
            await expect(
                userService.ChangePassword(userId, {
                    ...passwordData,
                    newPassword: "newpassword@123",
                })
            ).rejects.toThrow("Password must be at least 8 characters");

            expect(userRepository.findById).not.toHaveBeenCalled();
        });

        it("should reject password without lowercase letter", async () => {
            await expect(
                userService.ChangePassword(userId, {
                    ...passwordData,
                    newPassword: "NEWPASSWORD@123",
                })
            ).rejects.toThrow("Password must be at least 8 characters");

            expect(userRepository.findById).not.toHaveBeenCalled();
        });

        it("should reject password without special character", async () => {
            await expect(
                userService.ChangePassword(userId, {
                    ...passwordData,
                    newPassword: "NewPassword123",
                })
            ).rejects.toThrow("Password must be at least 8 characters");

            expect(userRepository.findById).not.toHaveBeenCalled();
        });

        it("should reject password containing whitespace", async () => {
            await expect(
                userService.ChangePassword(userId, {
                    ...passwordData,
                    newPassword: "New Password@123",
                })
            ).rejects.toThrow("Password must be at least 8 characters");

            expect(userRepository.findById).not.toHaveBeenCalled();
        });

        it("should throw error when user does not exist", async () => {
            userRepository.findById.mockResolvedValue(null);

            await expect(
                userService.ChangePassword(userId, passwordData)
            ).rejects.toThrow("User not found");

            expect(bcrypt.compare).not.toHaveBeenCalled();
            expect(bcrypt.hash).not.toHaveBeenCalled();
        });

        it("should throw error when current password is incorrect", async () => {
            userRepository.findById.mockResolvedValue(mockUser);
            bcrypt.compare.mockResolvedValue(false);

            await expect(
                userService.ChangePassword(userId, passwordData)
            ).rejects.toThrow("Current password is incorrect");

            expect(bcrypt.compare).toHaveBeenCalledWith(
                passwordData.currentPassword,
                mockUser.password
            );

            expect(bcrypt.hash).not.toHaveBeenCalled();
            expect(userRepository.updateUser).not.toHaveBeenCalled();
        });

        it("should change password successfully", async () => {
            const hashedPassword = "hashed-new-password";
            const updatedUser = {
                id: userId,
                username: "tester",
            };

            userRepository.findById.mockResolvedValue(mockUser);
            bcrypt.compare.mockResolvedValue(true);
            bcrypt.hash.mockResolvedValue(hashedPassword);
            userRepository.updateUser.mockResolvedValue(updatedUser);

            const result = await userService.ChangePassword(
                userId,
                passwordData
            );

            expect(userRepository.findById).toHaveBeenCalledWith(userId);

            expect(bcrypt.compare).toHaveBeenCalledWith(
                passwordData.currentPassword,
                mockUser.password
            );

            expect(bcrypt.hash).toHaveBeenCalledWith(
                passwordData.newPassword,
                9
            );

            expect(userRepository.updateUser).toHaveBeenCalledWith(
                userId,
                {
                    password: hashedPassword,
                }
            );

            expect(result).toEqual(updatedUser);
        });

        it("should propagate error when repository fails", async () => {
            userRepository.findById.mockRejectedValue(
                new Error("Database error")
            );

            await expect(
                userService.ChangePassword(userId, passwordData)
            ).rejects.toThrow("Database error");
        });
    });
});
