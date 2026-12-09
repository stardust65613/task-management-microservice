jest.mock("../../../src/repositories/file.repository", () => ({
    create: jest.fn(),
    findById: jest.fn(),
    update: jest.fn(),
    remove: jest.fn(),
    findManyByIds: jest.fn(),
}));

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

const fileRepository = require("../../../src/repositories/file.repository");
const { publish } = require("../../../src/rabbitmq/publisher");
const { minioClient } = require("../../../src/config/minio");
const FileEvent = require("../../../src/rabbitmq/constants");
const fileService = require("../../../src/services/file.service");

const VALID_FILE_TYPE = Object.values(FileType)[0];

describe("FileService Unit Test", () => {
    const userId = randomUUID();
    const fileId = randomUUID();

    const mockFile = {
        id: fileId,
        uploadedBy: userId,
        originalName: "test.png",
        objectName: "123-test.png",
        bucket: "test-bucket",
        mimeType: "image/png",
        size: 1024,
        type: VALID_FILE_TYPE,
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
    });

    // =================================
    // UPLOAD FILE
    // =================================

    describe("UploadFile", () => {
        it("should throw error when file is missing", async () => {
            await expect(
                fileService.UploadFile(null, userId, {})
            ).rejects.toThrow("File is required");

            expect(minioClient.putObject).not.toHaveBeenCalled();
            expect(fileRepository.create).not.toHaveBeenCalled();
        });

        it("should throw error when file type is invalid", async () => {
            await expect(
                fileService.UploadFile(uploadFile, userId, {
                    type: "INVALID_TYPE",
                })
            ).rejects.toThrow("Invalid file type");

            expect(minioClient.putObject).not.toHaveBeenCalled();
        });

        it("should upload file and create database record successfully", async () => {
            fileRepository.create.mockResolvedValue(mockFile);
            minioClient.putObject.mockResolvedValue(undefined);
            publish.mockResolvedValue(undefined);

            const result = await fileService.UploadFile(
                uploadFile,
                userId,
                { type: VALID_FILE_TYPE }
            );

            expect(minioClient.putObject).toHaveBeenCalledWith(
                "test-bucket",
                expect.stringMatching(/\.png$/),
                uploadFile.buffer,
                uploadFile.size,
                {
                    "Content-Type": uploadFile.mimetype,
                }
            );

            expect(fileRepository.create).toHaveBeenCalledWith(
                expect.objectContaining({
                    uploadedBy: userId,
                    originalName: uploadFile.originalname,
                    bucket: "test-bucket",
                    mimeType: uploadFile.mimetype,
                    size: uploadFile.size,
                    type: VALID_FILE_TYPE,
                })
            );

            expect(publish).toHaveBeenCalledWith(
                FileEvent.UPLOADED.exchange,
                FileEvent.UPLOADED.routingKey,
                {
                    fileId: mockFile.id,
                    uploadedBy: userId,
                    type: VALID_FILE_TYPE,
                }
            );

            expect(result).toEqual(mockFile);
        });
    });

    // =================================
    // UPDATE FILE
    // =================================

    describe("UpdateFile", () => {
        it("should throw error when file type is invalid", async () => {
            await expect(
                fileService.UpdateFile(fileId, userId, {
                    type: "INVALID_TYPE",
                })
            ).rejects.toThrow("Invalid file type");

            expect(fileRepository.update).not.toHaveBeenCalled();
        });

        it("should throw error when file does not exist", async () => {
            fileRepository.findById.mockResolvedValue(null);

            await expect(
                fileService.UpdateFile(fileId, userId, {
                    originalName: "new.png",
                })
            ).rejects.toThrow("File not found");
        });

        it("should throw error when user is not the owner", async () => {
            fileRepository.findById.mockResolvedValue(mockFile);

            await expect(
                fileService.UpdateFile(fileId, randomUUID(), {
                    originalName: "new.png",
                })
            ).rejects.toThrow("You are not the owner of this file");

            expect(fileRepository.update).not.toHaveBeenCalled();
        });

        it("should update file successfully", async () => {
            const updatedFile = {
                ...mockFile,
                originalName: "updated.png",
            };

            fileRepository.findById.mockResolvedValue(mockFile);
            fileRepository.update.mockResolvedValue(updatedFile);
            publish.mockResolvedValue(undefined);

            const result = await fileService.UpdateFile(
                fileId,
                userId,
                {
                    originalName: "updated.png",
                    type: VALID_FILE_TYPE,
                }
            );

            expect(fileRepository.update).toHaveBeenCalledWith(
                fileId,
                {
                    originalName: "updated.png",
                    type: VALID_FILE_TYPE,
                }
            );

            expect(publish).toHaveBeenCalledWith(
                FileEvent.UPLOADED.exchange,
                FileEvent.UPLOADED.routingKey,
                {
                    fileId: updatedFile.id,
                    originalName: "updated.png",
                    type: VALID_FILE_TYPE,
                }
            );

            expect(result).toEqual(updatedFile);
        });
    });

    // =================================
    // GET FILE
    // =================================

    describe("GetFile", () => {
        it("should return file information", async () => {
            fileRepository.findById.mockResolvedValue(mockFile);

            const result = await fileService.GetFile(fileId);

            expect(fileRepository.findById).toHaveBeenCalledWith(fileId);
            expect(result).toEqual(mockFile);
        });

        it("should return null when file does not exist", async () => {
            fileRepository.findById.mockResolvedValue(null);

            const result = await fileService.GetFile(fileId);

            expect(result).toBeNull();
        });
    });

    // =================================
    // DOWNLOAD FILE
    // =================================

    describe("DownloadFile", () => {
        it("should throw error when file does not exist", async () => {
            fileRepository.findById.mockResolvedValue(null);

            await expect(
                fileService.DownloadFile(fileId)
            ).rejects.toThrow("File not found");

            expect(minioClient.getObject).not.toHaveBeenCalled();
        });

        it("should download file successfully", async () => {
            const mockStream = { pipe: jest.fn() };

            fileRepository.findById.mockResolvedValue(mockFile);
            minioClient.getObject.mockResolvedValue(mockStream);

            const result = await fileService.DownloadFile(fileId);

            expect(minioClient.getObject).toHaveBeenCalledWith(
                mockFile.bucket,
                mockFile.objectName
            );

            expect(result).toEqual({
                stream: mockStream,
                metadata: mockFile,
            });
        });
    });

    // =================================
    // DELETE FILE
    // =================================

    describe("DeleteFile", () => {
        it("should throw error when file does not exist", async () => {
            fileRepository.findById.mockResolvedValue(null);

            await expect(
                fileService.DeleteFile(fileId, userId)
            ).rejects.toThrow("File not found");

            expect(minioClient.removeObject).not.toHaveBeenCalled();
        });

        it("should throw error when user is not the owner", async () => {
            fileRepository.findById.mockResolvedValue(mockFile);

            await expect(
                fileService.DeleteFile(fileId, randomUUID())
            ).rejects.toThrow("You are not the owner of this file");

            expect(minioClient.removeObject).not.toHaveBeenCalled();
            expect(fileRepository.remove).not.toHaveBeenCalled();
        });

        it("should delete file successfully", async () => {
            fileRepository.findById.mockResolvedValue(mockFile);
            minioClient.removeObject.mockResolvedValue(undefined);
            fileRepository.remove.mockResolvedValue(mockFile);
            publish.mockResolvedValue(undefined);

            const result = await fileService.DeleteFile(fileId, userId);

            expect(minioClient.removeObject).toHaveBeenCalledWith(
                mockFile.bucket,
                mockFile.objectName
            );

            expect(fileRepository.remove).toHaveBeenCalledWith(fileId);

            expect(publish).toHaveBeenCalledWith(
                FileEvent.DELETED.exchange,
                FileEvent.DELETED.routingKey,
                {
                    fileId,
                    uploadedBy: userId,
                }
            );

            expect(result).toEqual(mockFile);
        });
    });

    // =================================
    // DELETE FILE (INTERNAL)
    // =================================

    describe("deleteFile", () => {
        it("should throw error when file does not exist", async () => {
            fileRepository.findById.mockResolvedValue(null);

            await expect(
                fileService.deleteFile(fileId)
            ).rejects.toThrow("File not found");
        });

        it("should delete file without checking ownership", async () => {
            fileRepository.findById.mockResolvedValue(mockFile);
            minioClient.removeObject.mockResolvedValue(undefined);
            fileRepository.remove.mockResolvedValue(mockFile);
            publish.mockResolvedValue(undefined);

            const result = await fileService.deleteFile(fileId);

            expect(minioClient.removeObject).toHaveBeenCalledWith(
                mockFile.bucket,
                mockFile.objectName
            );

            expect(fileRepository.remove).toHaveBeenCalledWith(fileId);

            expect(publish).toHaveBeenCalledWith(
                FileEvent.DELETED.exchange,
                FileEvent.DELETED.routingKey,
                {
                    fileId,
                    uploadedBy: userId,
                }
            );

            expect(result).toEqual(mockFile);
        });
    });

    // =================================
    // CHECK FILE EXISTS
    // =================================

    describe("CheckFileExists", () => {
        it("should return true when file exists", async () => {
            fileRepository.findById.mockResolvedValue(mockFile);

            const result = await fileService.CheckFileExists(fileId);

            expect(result).toBe(true);
        });

        it("should return false when file does not exist", async () => {
            fileRepository.findById.mockResolvedValue(null);

            const result = await fileService.CheckFileExists(fileId);

            expect(result).toBe(false);
        });
    });

    // =================================
    // GET FILES BY IDS
    // =================================

    describe("getFilesByIds", () => {
        it("should return files by ids", async () => {
            const files = [mockFile];

            fileRepository.findManyByIds.mockResolvedValue(files);

            const result = await fileService.getFilesByIds([fileId]);

            expect(fileRepository.findManyByIds).toHaveBeenCalledWith([
                fileId,
            ]);

            expect(result).toEqual(files);
        });

        it("should return empty array when no files match", async () => {
            fileRepository.findManyByIds.mockResolvedValue([]);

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
            fileRepository.findById.mockResolvedValue(null);

            await expect(
                fileService.PreviewFile(fileId)
            ).rejects.toThrow("File not found");

            expect(minioClient.getObject).not.toHaveBeenCalled();
        });

        it("should throw error when file type does not support preview", async () => {
            fileRepository.findById.mockResolvedValue({
                ...mockFile,
                mimeType: "application/zip",
            });

            await expect(
                fileService.PreviewFile(fileId)
            ).rejects.toThrow("This file type does not support preview");

            expect(minioClient.getObject).not.toHaveBeenCalled();
        });

        it("should preview image successfully", async () => {
            const mockStream = { pipe: jest.fn() };

            fileRepository.findById.mockResolvedValue(mockFile);
            minioClient.getObject.mockResolvedValue(mockStream);

            const result = await fileService.PreviewFile(fileId);

            expect(minioClient.getObject).toHaveBeenCalledWith(
                mockFile.bucket,
                mockFile.objectName
            );

            expect(result).toEqual({
                stream: mockStream,
                metadata: mockFile,
            });
        });

        it("should preview PDF successfully", async () => {
            const pdfFile = {
                ...mockFile,
                mimeType: "application/pdf",
            };

            const mockStream = { pipe: jest.fn() };

            fileRepository.findById.mockResolvedValue(pdfFile);
            minioClient.getObject.mockResolvedValue(mockStream);

            const result = await fileService.PreviewFile(fileId);

            expect(result).toEqual({
                stream: mockStream,
                metadata: pdfFile,
            });
        });
    });
});
