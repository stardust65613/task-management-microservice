
jest.mock("../../../src/repositories/user.repository", () => ({
    findByEmail: jest.fn(),
    findByUsername: jest.fn(),
    findById: jest.fn(),
    createUser: jest.fn(),
}));

jest.mock("bcrypt", () => ({
    hash: jest.fn(),
    compare: jest.fn(),
}));

jest.mock("jsonwebtoken", () => ({
    sign: jest.fn(),
    verify: jest.fn(),
}));

const userRepository = require("../../../src/repositories/user.repository");
const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const authService = require("../../../src/services/auth.service");

describe("AuthService Unit Test", () => {

    beforeEach(() => {
        jest.clearAllMocks();

        process.env.JWT_SECRET = "test-access-secret";
        process.env.JWT_REFRESH_SECRET = "test-refresh-secret";
    });

    // =================================
    // REGISTER
    // =================================

    describe("register", () => {

        const registerData = {
            email: "test@gmail.com",
            username: "tester",
            password: "Abcdef@123",
        };

        it("should throw error when required fields are missing", async () => {
            await expect(
                authService.register({
                    email: "",
                    username: "tester",
                    password: "Abcdef@123",
                })
            ).rejects.toThrow("Missing required fields");

            expect(userRepository.findByEmail).not.toHaveBeenCalled();
        });

        it("should throw error when password is shorter than 8 characters", async () => {
            await expect(
                authService.register({
                    ...registerData,
                    password: "Ab@123",
                })
            ).rejects.toThrow("Password must be at least 8 characters");

            expect(userRepository.findByEmail).not.toHaveBeenCalled();
        });

        it("should throw error when password has no uppercase letter", async () => {
            await expect(
                authService.register({
                    ...registerData,
                    password: "abcdef@123",
                })
            ).rejects.toThrow("Password must be at least 8 characters");

            expect(userRepository.findByEmail).not.toHaveBeenCalled();
        });

        it("should throw error when password has no lowercase letter", async () => {
            await expect(
                authService.register({
                    ...registerData,
                    password: "ABCDEFG@123",
                })
            ).rejects.toThrow("Password must be at least 8 characters");

            expect(userRepository.findByEmail).not.toHaveBeenCalled();
        });

        it("should throw error when password has no special character", async () => {
            await expect(
                authService.register({
                    ...registerData,
                    password: "Abcdefg123",
                })
            ).rejects.toThrow("Password must be at least 8 characters");

            expect(userRepository.findByEmail).not.toHaveBeenCalled();
        });

        it("should throw error when password contains whitespace", async () => {
            await expect(
                authService.register({
                    ...registerData,
                    password: "Abcdef 1@",
                })
            ).rejects.toThrow("Password must be at least 8 characters");

            expect(userRepository.findByEmail).not.toHaveBeenCalled();
        });

        it("should throw error when email already exists", async () => {
            userRepository.findByEmail.mockResolvedValue({
                id: 1,
                email: registerData.email,
            });

            await expect(
                authService.register(registerData)
            ).rejects.toThrow("Email already exists");

            expect(userRepository.createUser).not.toHaveBeenCalled();
        });

        it("should throw error when username already exists", async () => {
            userRepository.findByEmail.mockResolvedValue(null);

            userRepository.findByUsername.mockResolvedValue({
                id: 2,
                username: registerData.username,
            });

            await expect(
                authService.register(registerData)
            ).rejects.toThrow("Username already exists");

            expect(userRepository.createUser).not.toHaveBeenCalled();
        });

        it("should register user successfully", async () => {
            const hashedPassword = "hashed-password";

            const createdUser = {
                id: 1,
                email: registerData.email,
                username: registerData.username,
            };

            userRepository.findByEmail.mockResolvedValue(null);
            userRepository.findByUsername.mockResolvedValue(null);

            bcrypt.hash.mockResolvedValue(hashedPassword);
            userRepository.createUser.mockResolvedValue(createdUser);

            const result = await authService.register(registerData);

            expect(bcrypt.hash).toHaveBeenCalledWith(
                registerData.password,
                9
            );

            expect(userRepository.createUser).toHaveBeenCalledWith({
                email: registerData.email,
                username: registerData.username,
                password: hashedPassword,
            });

            expect(result).toEqual(createdUser);
        });

        it("should propagate error when repository fails", async () => {
            userRepository.findByEmail.mockRejectedValue(
                new Error("Database error")
            );

            await expect(
                authService.register(registerData)
            ).rejects.toThrow("Database error");
        });
    });

    // =================================
    // LOGIN
    // =================================

    describe("login", () => {

        const loginData = {
            email: "test@gmail.com",
            password: "Abcdef@123",
        };

        const mockUser = {
            id: 1,
            email: "test@gmail.com",
            username: "tester",
            password: "hashed-password",
            roles: ["USER"],
        };

        it("should throw error when required fields are missing", async () => {
            await expect(
                authService.login({
                    email: "",
                    password: "",
                })
            ).rejects.toThrow("Missing required fields");

            expect(userRepository.findByEmail).not.toHaveBeenCalled();
        });

        it("should reject password that does not meet requirements", async () => {
            await expect(
                authService.login({
                    email: loginData.email,
                    password: "abc123",
                })
            ).rejects.toThrow("Invalid email or password");

            expect(userRepository.findByEmail).not.toHaveBeenCalled();
        });

        it("should throw error when user does not exist", async () => {
            userRepository.findByEmail.mockResolvedValue(null);

            await expect(
                authService.login(loginData)
            ).rejects.toThrow("Invalid email or password");

            expect(bcrypt.compare).not.toHaveBeenCalled();
        });

        it("should throw error when password is incorrect", async () => {
            userRepository.findByEmail.mockResolvedValue(mockUser);
            bcrypt.compare.mockResolvedValue(false);

            await expect(
                authService.login(loginData)
            ).rejects.toThrow("Invalid email or password");

            expect(jwt.sign).not.toHaveBeenCalled();
        });

        it("should login successfully and return tokens", async () => {
            userRepository.findByEmail.mockResolvedValue(mockUser);
            bcrypt.compare.mockResolvedValue(true);

            jwt.sign
                .mockReturnValueOnce("mock-access-token")
                .mockReturnValueOnce("mock-refresh-token");

            const result = await authService.login(loginData);

            expect(userRepository.findByEmail).toHaveBeenCalledWith(
                loginData.email
            );

            expect(bcrypt.compare).toHaveBeenCalledWith(
                loginData.password,
                mockUser.password
            );

            expect(jwt.sign).toHaveBeenNthCalledWith(
                1,
                {
                    id: mockUser.id,
                    email: mockUser.email,
                    roles: mockUser.roles,
                },
                process.env.JWT_SECRET,
                { expiresIn: "15m" }
            );

            expect(jwt.sign).toHaveBeenNthCalledWith(
                2,
                { id: mockUser.id },
                process.env.JWT_REFRESH_SECRET,
                { expiresIn: "7d" }
            );

            expect(result).toEqual({
                accessToken: "mock-access-token",
                refreshToken: "mock-refresh-token",
                user: {
                    id: mockUser.id,
                    email: mockUser.email,
                    username: mockUser.username,
                },
            });
        });

        it("should propagate error when repository fails", async () => {
            userRepository.findByEmail.mockRejectedValue(
                new Error("Database error")
            );

            await expect(
                authService.login(loginData)
            ).rejects.toThrow("Database error");
        });
    });

    // =================================
    // REFRESH ACCESS TOKEN
    // =================================

    describe("RefreshAccessToken", () => {

        const refreshToken = "mock-refresh-token";

        const mockUser = {
            id: 1,
            email: "test@gmail.com",
            username: "tester",
            roles: ["USER"],
        };

        it("should throw error when refresh token is missing", async () => {
            await expect(
                authService.RefreshAccessToken("")
            ).rejects.toThrow("Refresh token is required");

            expect(jwt.verify).not.toHaveBeenCalled();
        });

        it("should throw error when refresh token is invalid", async () => {
            jwt.verify.mockImplementation(() => {
                throw new Error("Invalid token");
            });

            await expect(
                authService.RefreshAccessToken(refreshToken)
            ).rejects.toThrow("Invalid token");

            expect(userRepository.findById).not.toHaveBeenCalled();
        });

        it("should throw error when user does not exist", async () => {
            jwt.verify.mockReturnValue({ id: 1 });
            userRepository.findById.mockResolvedValue(null);

            await expect(
                authService.RefreshAccessToken(refreshToken)
            ).rejects.toThrow("User not found");

            expect(jwt.sign).not.toHaveBeenCalled();
        });

        it("should refresh access token successfully", async () => {
            jwt.verify.mockReturnValue({ id: 1 });
            userRepository.findById.mockResolvedValue(mockUser);
            jwt.sign.mockReturnValue("new-access-token");

            const result = await authService.RefreshAccessToken(refreshToken);

            expect(jwt.verify).toHaveBeenCalledWith(
                refreshToken,
                process.env.JWT_REFRESH_SECRET
            );

            expect(userRepository.findById).toHaveBeenCalledWith(1);

            expect(jwt.sign).toHaveBeenCalledWith(
                {
                    id: mockUser.id,
                    email: mockUser.email,
                    roles: mockUser.roles,
                },
                process.env.JWT_SECRET,
                { expiresIn: "15m" }
            );

            expect(result).toEqual({
                accessToken: "new-access-token",
            });
        });
    });

    // =================================
    // LOGOUT
    // =================================

    describe("logout", () => {

        it("should return undefined", async () => {
            const result = await authService.logout();

            expect(result).toBeUndefined();
        });
    });
});
