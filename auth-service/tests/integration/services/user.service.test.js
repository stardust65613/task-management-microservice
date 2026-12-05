
jest.mock("../../../src/rabbitmq/publisher", () => ({
    publish: jest.fn(),
}));

jest.mock("../../../src/rabbitmq/rpcClient", () => ({
    request: jest.fn(),
}));

const { randomUUID } = require("crypto");
const bcrypt = require("bcrypt");

const prisma = require("../../../src/lib/prisma");
const userRepository = require("../../../src/repositories/user.repository");
const userService = require("../../../src/services/user.service");

const { publish } = require("../../../src/rabbitmq/publisher");
const { request } = require("../../../src/rabbitmq/rpcClient");

describe("UserService Integration Test", () => {
    let testUsers = [];

    const createTestUser = async (data = {}) => {
        const uniqueId = randomUUID();

        const user = await userRepository.createUser({
            username: `tester_${uniqueId}`,
            email: `${uniqueId}@test.com`,
            password: await bcrypt.hash("OldPassword@123", 9),
            ...data,
        });

        testUsers.push(user.id);

        return user;
    };

    beforeEach(() => {
        jest.clearAllMocks();
        testUsers = [];
    });

    afterEach(async () => {
        for (const id of testUsers) {
            const user = await userRepository.findById(id);

            if (user) {
                await userRepository.deleteUser(id);
            }
        }
    });

    afterAll(async () => {
        await prisma.$disconnect();
    });

    // =================================
    // GET USER INFORMATION
    // =================================

    describe("GetUserInformation", () => {
        it("should return public user information", async () => {
            const user = await createTestUser();

            const result = await userService.GetUserInformation(user.id);

            expect(result).toEqual({
                username: user.username,
                avatar: user.avatar,
                createdAt: user.createdAt,
                email: user.email,
                isActive: user.isActive,
            });
        });

        it("should return null when user does not exist", async () => {
            const result = await userService.GetUserInformation(
                randomUUID()
            );

            expect(result).toBeNull();
        });
    });

    // =================================
    // GET USER INFORMATION BY EMAIL
    // =================================

    describe("GetUserInfoByEmail", () => {
        it("should return user information by email", async () => {
            const user = await createTestUser();

            const result = await userService.GetUserInfoByEmail(user.email);

            expect(result).toEqual({
                id: user.id,
                username: user.username,
                avatar: user.avatar,
                createdAt: user.createdAt,
                email: user.email,
                isActive: user.isActive,
            });
        });

        it("should return null when email does not exist", async () => {
            const result = await userService.GetUserInfoByEmail(
                "not-found@test.com"
            );

            expect(result).toBeNull();
        });
    });

    // =================================
    // GET MY INFORMATION
    // =================================

    describe("GetMyInformation", () => {
        it("should return complete user information", async () => {
            const user = await createTestUser();

            const result = await userService.GetMyInformation(user.id);

            expect(result.id).toBe(user.id);
            expect(result.email).toBe(user.email);
            expect(result.username).toBe(user.username);
            expect(result.password).toBe(user.password);
        });
    });

    // =================================
    // EDIT INFORMATION
    // =================================

    describe("EditInfomation", () => {
        it("should update user information successfully", async () => {
            const user = await createTestUser();

            const result = await userService.EditInfomation(user.id, {
                username: "updated_username",
                firstName: "John",
                lastName: "Doe",
            });

            expect(result.username).toBe("updated_username");
            expect(result.firstName).toBe("John");
            expect(result.lastName).toBe("Doe");

            const updatedUser = await userRepository.findById(user.id);

            expect(updatedUser.username).toBe("updated_username");
        });

        it("should throw error when username is missing", async () => {
            const user = await createTestUser();

            await expect(
                userService.EditInfomation(user.id, {
                    firstName: "John",
                })
            ).rejects.toThrow("Username must not be null.");
        });

        it("should throw error when user does not exist", async () => {
            await expect(
                userService.EditInfomation(randomUUID(), {
                    username: "new_username",
                })
            ).rejects.toThrow("User not found");
        });

        it("should throw error when username already exists", async () => {
            const user1 = await createTestUser();
            const user2 = await createTestUser();

            await expect(
                userService.EditInfomation(user2.id, {
                    username: user1.username,
                })
            ).rejects.toThrow("Username already exists");
        });
    });

    // =================================
    // CHECK USER EXISTS
    // =================================

    describe("CheckUserExists", () => {
        it("should return true when user exists", async () => {
            const user = await createTestUser();

            const result = await userService.CheckUserExists(user.id);

            expect(result).toEqual({
                exists: true,
            });
        });

        it("should return false when user does not exist", async () => {
            const result = await userService.CheckUserExists(randomUUID());

            expect(result).toEqual({
                exists: false,
            });
        });
    });

    // =================================
    // GET USERS BY IDS
    // =================================

    describe("getUsersByIds", () => {
        it("should return users by ids", async () => {
            const user1 = await createTestUser();
            const user2 = await createTestUser();

            const result = await userService.getUsersByIds([
                user1.id,
                user2.id,
            ]);

            expect(result.users).toHaveLength(2);

            expect(result.users.map(user => user.id)).toEqual(
                expect.arrayContaining([user1.id, user2.id])
            );

            expect(result.users[0]).not.toHaveProperty("password");
        });

        it("should return empty array when no users match", async () => {
            const result = await userService.getUsersByIds([
                randomUUID(),
            ]);

            expect(result).toEqual({
                users: [],
            });
        });
    });

    // =================================
    // UPDATE AVATAR
    // =================================

    describe("UpdateAvatar", () => {
        it("should throw error when fileId is missing", async () => {
            const user = await createTestUser();

            await expect(
                userService.UpdateAvatar(user.id, null)
            ).rejects.toThrow("fileId must not be null");
        });

        it("should throw error when file does not exist", async () => {
            const user = await createTestUser();

            request.mockResolvedValue(false);

            await expect(
                userService.UpdateAvatar(user.id, "file-001")
            ).rejects.toThrow("File not found");
        });

        it("should throw error when user does not exist", async () => {
            request.mockResolvedValue(true);

            await expect(
                userService.UpdateAvatar(randomUUID(), "file-001")
            ).rejects.toThrow("User not found");
        });

        it("should update avatar successfully", async () => {
            const user = await createTestUser();

            request.mockResolvedValue(true);

            const result = await userService.UpdateAvatar(
                user.id,
                "file-001"
            );

            expect(result.avatar).toBe("file-001");

            const updatedUser = await userRepository.findById(user.id);

            expect(updatedUser.avatar).toBe("file-001");
            expect(publish).not.toHaveBeenCalled();
        });

        it("should delete old avatar after updating", async () => {
            const user = await createTestUser({
                avatar: "old-file",
            });

            request.mockResolvedValue(true);
            publish.mockResolvedValue(true);

            await userService.UpdateAvatar(user.id, "new-file");

            const updatedUser = await userRepository.findById(user.id);

            expect(updatedUser.avatar).toBe("new-file");

            expect(publish).toHaveBeenCalledWith(
                "file.events",
                "file.deleted",
                {
                    fileId: "old-file",
                }
            );
        });

        it("should not update when avatar is unchanged", async () => {
            const user = await createTestUser({
                avatar: "same-file",
            });

            request.mockResolvedValue(true);

            const result = await userService.UpdateAvatar(
                user.id,
                "same-file"
            );

            expect(result.avatar).toBe("same-file");
            expect(publish).not.toHaveBeenCalled();
        });
    });

    // =================================
    // DELETE USER
    // =================================

    describe("DeleteUser", () => {
        it("should throw error when userId is missing", async () => {
            await expect(
                userService.DeleteUser(null)
            ).rejects.toThrow("userId must not be null");
        });

        it("should delete user successfully", async () => {
            const user = await createTestUser();

            const result = await userService.DeleteUser(user.id);

            expect(result.id).toBe(user.id);

            const deletedUser = await userRepository.findById(user.id);

            expect(deletedUser).toBeNull();
        });
    });

    // =================================
    // CHANGE PASSWORD
    // =================================

    describe("ChangePassword", () => {
        const passwordData = {
            currentPassword: "OldPassword@123",
            newPassword: "NewPassword@123",
        };

        it("should change password successfully", async () => {
            const user = await createTestUser();

            const result = await userService.ChangePassword(
                user.id,
                passwordData
            );

            const updatedUser = await userRepository.findById(user.id);

            expect(result.id).toBe(user.id);

            expect(
                await bcrypt.compare(
                    passwordData.newPassword,
                    updatedUser.password
                )
            ).toBe(true);

            expect(
                await bcrypt.compare(
                    passwordData.currentPassword,
                    updatedUser.password
                )
            ).toBe(false);
        });

        it("should throw error when current password is incorrect", async () => {
            const user = await createTestUser();

            const oldHash = user.password;

            await expect(
                userService.ChangePassword(user.id, {
                    currentPassword: "WrongPassword@123",
                    newPassword: "NewPassword@123",
                })
            ).rejects.toThrow("Current password is incorrect");

            const updatedUser = await userRepository.findById(user.id);

            expect(updatedUser.password).toBe(oldHash);
        });

        it("should reject invalid new password", async () => {
            const user = await createTestUser();

            await expect(
                userService.ChangePassword(user.id, {
                    currentPassword: "OldPassword@123",
                    newPassword: "weak",
                })
            ).rejects.toThrow("Password must be at least 8 characters");

            const updatedUser = await userRepository.findById(user.id);

            expect(updatedUser.password).toBe(user.password);
        });

        it("should throw error when user does not exist", async () => {
            await expect(
                userService.ChangePassword(randomUUID(), passwordData)
            ).rejects.toThrow("User not found");
        });
    });

    // =================================
    // USER DASHBOARD STATISTICS
    // =================================

    describe("GetUserDashboardStatistics", () => {
        it("should throw error when userId is missing", async () => {
            await expect(
                userService.GetUserDashboardStatistics(null)
            ).rejects.toThrow("userId must not be null");
        });

        it("should return combined project and task statistics", async () => {
            const user = await createTestUser();

            request.mockImplementation(async (queue, payload) => {
                switch (payload.action) {
                    case "GET_USER_PROJECT_IDS":
                        return {
                            projectIds: ["project-001", "project-002"],
                        };

                    case "GET_PROJECT_STATISTICS":
                        return {
                            totalProjects: 2,
                        };

                    case "GET_USER_TASKS_STATISTICS":
                        return {
                            totalTasks: 10,
                            completedTasks: 5,
                        };

                    default:
                        throw new Error("Unknown RPC action");
                }
            });

            const result = await userService.GetUserDashboardStatistics(
                user.id
            );

            expect(result).toEqual({
                totalProjects: 2,
                totalTasks: 10,
                completedTasks: 5,
            });

            expect(request).toHaveBeenCalledTimes(3);
        });
    });
});
