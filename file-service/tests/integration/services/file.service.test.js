
jest.mock("../../../src/rabbitmq/publisher", () => ({
    publish: jest.fn(),
}));

jest.mock("../../../src/config/minio", () => ({
    minioClient: {
        putObject: jest.fn(),
        getObject: jest.fn(),
        removeObject: jest.fn(),
    },
}));

const { randomUUID } = require("crypto");

const { FileType } = require("@prisma/client");

const prisma = require("../../../src/lib/prisma");
const fileRepository = require("../../../src/repositories/file.repository");
const fileService = require("../../../src/services/file.service");

const { minioClient } = require("../../../src/config/minio");
const { publish } = require("../../../src/rabbitmq/publisher");
const FileEvent = require("../../../src/rabbitmq/constants");

const VALID_FILE_TYPE = Object.values(FileType)[0];

describe("FileService Integration Test", () => {
    let testFiles = [];

    const userId = randomUUID();

    const createTestFile = async (data = {}) => {
        const uniqueId = randomUUID();

        const file = await fileRepository.create({
            uploadedBy: userId,
            originalName: `test_${uniqueId}.png`,
            objectName: `${uniqueId}.png`,
            bucket: "test-bucket",
            mimeType: "image/png",
            size: 1024,
            type: VALID_FILE_TYPE,
            ...data,
        });

        testFiles.push(file.id);

        return file;
    };

    const uploadFile = {
        originalname: "test.png",
        mimetype: "image/png",
        buffer: Buffer.from("test"),
        size: 4,
    };

    beforeEach(() => {
        jest.clearAllMocks();

        process.env.MINIO_BUCKET = "test-bucket";

        minioClient.putObject.mockResolvedValue(undefined);
        minioClient.getObject.mockResolvedValue({
            pipe: jest.fn(),
        });
        minioClient.removeObject.mockResolvedValue(undefined);

        publish.mockResolvedValue(undefined);
    });

    afterEach(async () => {
        for (const id of testFiles) {
            const file = await fileRepository.findById(id);

            if (file) {
                await fileRepository.remove(id);
            }
        }

        testFiles = [];
    });

    afterAll(async () => {
        await prisma.$disconnect();
    });

    // =================================
    // UPLOAD FILE
    // =================================

    describe("UploadFile", () => {
        it("should throw error when file is missing", async () => {
            await expect(
                fileService.UploadFile(null, userId, {})
            ).rejects.toThrow("File is required");
        });

        it("should throw error when file type is invalid", async () => {
            await expect(
                fileService.UploadFile(uploadFile, userId, {
                    type: "INVALID_TYPE",
                })
            ).rejects.toThrow("Invalid file type");
        });

        it("should upload file and save database record successfully", async () => {
            const result = await fileService.UploadFile(
                uploadFile,
                userId,
                { type: VALID_FILE_TYPE }
            );

            testFiles.push(result.id);

            const savedFile = await fileRepository.findById(result.id);

            expect(savedFile).not.toBeNull();
            expect(savedFile.uploadedBy).toBe(userId);
            expect(savedFile.originalName).toBe("test.png");
            expect(savedFile.bucket).toBe("test-bucket");
            expect(savedFile.mimeType).toBe("image/png");
            expect(savedFile.size).toBe(4);
            expect(savedFile.type).toBe(VALID_FILE_TYPE);

            expect(minioClient.putObject).toHaveBeenCalledTimes(1);

            expect(publish).toHaveBeenCalledWith(
                FileEvent.UPLOADED.exchange,
                FileEvent.UPLOADED.routingKey,
                {
                    fileId: result.id,
                    uploadedBy: userId,
                    type: VALID_FILE_TYPE,
                }
            );
        });
    });

    // =================================
    // UPDATE FILE
    // =================================

    describe("UpdateFile", () => {
        it("should throw error when file does not exist", async () => {
            await expect(
                fileService.UpdateFile(randomUUID(), userId, {
                    originalName: "updated.png",
                })
            ).rejects.toThrow("File not found");
        });

        it("should throw error when user is not the owner", async () => {
            const file = await createTestFile();

            await expect(
                fileService.UpdateFile(file.id, randomUUID(), {
                    originalName: "updated.png",
                })
            ).rejects.toThrow("You are not the owner of this file");

            const unchangedFile = await fileRepository.findById(file.id);

            expect(unchangedFile.originalName).toBe(file.originalName);
        });

        it("should throw error when file type is invalid", async () => {
            const file = await createTestFile();

            await expect(
                fileService.UpdateFile(file.id, userId, {
                    type: "INVALID_TYPE",
                })
            ).rejects.toThrow("Invalid file type");
        });

        it("should update file successfully", async () => {
            const file = await createTestFile();

            const result = await fileService.UpdateFile(
                file.id,
                userId,
                {
                    originalName: "updated.png",
                    type: VALID_FILE_TYPE,
                }
            );

            const updatedFile = await fileRepository.findById(file.id);

            expect(result.id).toBe(file.id);
            expect(updatedFile.originalName).toBe("updated.png");
            expect(updatedFile.type).toBe(VALID_FILE_TYPE);

            expect(publish).toHaveBeenCalledWith(
                FileEvent.UPLOADED.exchange,
                FileEvent.UPLOADED.routingKey,
                {
                    fileId: file.id,
                    originalName: "updated.png",
                    type: VALID_FILE_TYPE,
                }
            );
        });
    });

    // =================================
    // GET FILE
    // =================================

    describe("GetFile", () => {
        it("should return file information", async () => {
            const file = await createTestFile();

            const result = await fileService.GetFile(file.id);

            expect(result).toEqual(file);
        });

        it("should return null when file does not exist", async () => {
            const result = await fileService.GetFile(randomUUID());

            expect(result).toBeNull();
        });
    });

    // =================================
    // DOWNLOAD FILE
    // =================================

    describe("DownloadFile", () => {
        it("should throw error when file does not exist", async () => {
            await expect(
                fileService.DownloadFile(randomUUID())
            ).rejects.toThrow("File not found");

            expect(minioClient.getObject).not.toHaveBeenCalled();
        });

        it("should download file successfully", async () => {
            const file = await createTestFile();
            const mockStream = { pipe: jest.fn() };

            minioClient.getObject.mockResolvedValue(mockStream);

            const result = await fileService.DownloadFile(file.id);

            expect(result.metadata).toEqual(file);
            expect(result.stream).toBe(mockStream);

            expect(minioClient.getObject).toHaveBeenCalledWith(
                file.bucket,
                file.objectName
            );
        });
    });

    // =================================
    // DELETE FILE
    // =================================

    describe("DeleteFile", () => {
        it("should throw error when file does not exist", async () => {
            await expect(
                fileService.DeleteFile(randomUUID(), userId)
            ).rejects.toThrow("File not found");
        });

        it("should throw error when user is not the owner", async () => {
            const file = await createTestFile();

            await expect(
                fileService.DeleteFile(file.id, randomUUID())
            ).rejects.toThrow("You are not the owner of this file");

            const existingFile = await fileRepository.findById(file.id);

            expect(existingFile).not.toBeNull();
            expect(minioClient.removeObject).not.toHaveBeenCalled();
        });

        it("should delete file successfully", async () => {
            const file = await createTestFile();

            const result = await fileService.DeleteFile(
                file.id,
                userId
            );

            const deletedFile = await fileRepository.findById(file.id);

            expect(result.id).toBe(file.id);
            expect(deletedFile).toBeNull();

            expect(minioClient.removeObject).toHaveBeenCalledWith(
                file.bucket,
                file.objectName
            );

            expect(publish).toHaveBeenCalledWith(
                FileEvent.DELETED.exchange,
                FileEvent.DELETED.routingKey,
                {
                    fileId: file.id,
                    uploadedBy: userId,
                }
            );
        });
    });

    // =================================
    // DELETE FILE (INTERNAL)
    // =================================

    describe("deleteFile", () => {
        it("should throw error when file does not exist", async () => {
            await expect(
                fileService.deleteFile(randomUUID())
            ).rejects.toThrow("File not found");
        });

        it("should delete file without ownership check", async () => {
            const file = await createTestFile();

            const result = await fileService.deleteFile(file.id);

            const deletedFile = await fileRepository.findById(file.id);

            expect(result.id).toBe(file.id);
            expect(deletedFile).toBeNull();

            expect(minioClient.removeObject).toHaveBeenCalledWith(
                file.bucket,
                file.objectName
            );

            expect(publish).toHaveBeenCalledWith(
                FileEvent.DELETED.exchange,
                FileEvent.DELETED.routingKey,
                {
                    fileId: file.id,
                    uploadedBy: file.uploadedBy,
                }
            );
        });
    });

    // =================================
    // CHECK FILE EXISTS
    // =================================

    describe("CheckFileExists", () => {
        it("should return true when file exists", async () => {
            const file = await createTestFile();

            const result = await fileService.CheckFileExists(file.id);

            expect(result).toBe(true);
        });

        it("should return false when file does not exist", async () => {
            const result = await fileService.CheckFileExists(randomUUID());

            expect(result).toBe(false);
        });
    });

    // =================================
    // GET FILES BY IDS
    // =================================

    describe("getFilesByIds", () => {
        it("should return files by ids", async () => {
            const file1 = await createTestFile();
            const file2 = await createTestFile();

            const result = await fileService.getFilesByIds([
                file1.id,
                file2.id,
            ]);

            expect(result).toHaveLength(2);

            expect(result.map(file => file.id)).toEqual(
                expect.arrayContaining([file1.id, file2.id])
            );
        });

        it("should return empty array when no files match", async () => {
            const result = await fileService.getFilesByIds([
                randomUUID(),
            ]);

            expect(result).toEqual([]);
        });
    });

    // =================================
    // PREVIEW FILE
    // =================================

    describe("PreviewFile", () => {
        it("should throw error when file does not exist", async () => {
            await expect(
                fileService.PreviewFile(randomUUID())
            ).rejects.toThrow("File not found");
        });

        it("should throw error when file type does not support preview", async () => {
            const file = await createTestFile({
                originalName: "test.zip",
                objectName: "test.zip",
                mimeType: "application/zip",
            });

            await expect(
                fileService.PreviewFile(file.id)
            ).rejects.toThrow("This file type does not support preview");

            expect(minioClient.getObject).not.toHaveBeenCalled();
        });

        it("should preview image successfully", async () => {
            const file = await createTestFile();

            const mockStream = { pipe: jest.fn() };

            minioClient.getObject.mockResolvedValue(mockStream);

            const result = await fileService.PreviewFile(file.id);

            expect(result).toEqual({
                stream: mockStream,
                metadata: file,
            });

            expect(minioClient.getObject).toHaveBeenCalledWith(
                file.bucket,
                file.objectName
            );
        });

        it("should preview PDF successfully", async () => {
            const file = await createTestFile({
                originalName: "test.pdf",
                objectName: "test.pdf",
                mimeType: "application/pdf",
            });

            const mockStream = { pipe: jest.fn() };

            minioClient.getObject.mockResolvedValue(mockStream);

            const result = await fileService.PreviewFile(file.id);

            expect(result.metadata).toEqual(file);
            expect(result.stream).toBe(mockStream);
        });
    });
});
