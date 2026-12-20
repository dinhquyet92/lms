import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { AuthUser } from './auth.js';

/**
 * Quyền theo từng bản ghi: giảng viên chỉ thao tác trên khóa học mình phụ trách (Course.ownerId).
 * Quản trị thao tác được mọi khóa. Khóa chưa có người phụ trách chỉ quản trị sửa được, cho đến khi quản trị gán.
 */
export const ownedCourses = (u: AuthUser) => (u.role === 'INSTRUCTOR' ? { ownerId: u.id } : {});

export async function courseForEdit(prisma: any, u: AuthUser, courseId: string) {
  const c = await prisma.course.findUnique({ where: { id: courseId } });
  if (!c) throw new NotFoundException('Không tìm thấy khóa học');
  if (u.role !== 'ADMIN' && c.ownerId !== u.id) throw new ForbiddenException('Bạn chỉ sửa được khóa học mình phụ trách');
  return c;
}
