-- Thu thập OAI-PMH đọc tiếp lượt dở dang giữa các lần chạy (resumptionToken), thay vì lùi mốc và đọc lại từ đầu
ALTER TABLE "LibrarySync" ADD COLUMN "resumeToken" TEXT,
ADD COLUMN "passFrom" TIMESTAMPTZ,
ADD COLUMN "passMax" TIMESTAMPTZ;
