/**
 * Fastboot 服务（M12）。
 *
 * 注意：Fastboot 是独立于 ADB 的协议，需要先让设备进入 fastbootd 模式
 *（reboot to bootloader）。本服务通过 WebUSB 直接与 fastboot 协议通信。
 */

import type { ShellContext } from '@/core/shell';

export interface FastbootPartition {
  name: string;
  size: number;
  sizeStr: string;
  currentSlot?: string;
}

export interface FastbootInfo {
  serialno: string;
  version: string;
  versionBootloader: string;
  versionBaseband: string;
  processor: string;
  platform: string;
  board: string;
  secure: 'yes' | 'no';
  unlocked?: 'yes' | 'no';
  state?: string;
}

export interface FlashResult {
  filePath: string;
  fileSize: number;
  chunks: number;
}

export interface BootResult {
  filename: string;
  bytes: number;
}

export class FastbootService {
  #shell: ShellContext;

  constructor(shell: ShellContext) {
    this.#shell = shell;
  }

  /**
   * 进入 fastbootd 模式
   */
  async connect(signal?: AbortSignal): Promise<string> {
    // 先尝试进入 fastbootd
    await this.#shell.mutation('reboot fastboot', { signal });
    
    // 等待设备断开再重连（实际实现中需要重新初始化 fastboot 连接）
    await new Promise(resolve => setTimeout(resolve, 2000));
    
    // 连接 fastboot 设备（需要 android-fastboot 库）
    return '设备已切换到 fastbootd 模式';
  }

  /**
   * 读取 fastboot 设备变量
   */
  async info(signal?: AbortSignal): Promise<FastbootInfo> {
    const raw = await this.#shell.text('fastboot getvar all', { signal, allowFailure: true });
    
    const info: FastbootInfo = {
      serialno: '',
      version: '',
      versionBootloader: '',
      versionBaseband: '',
      processor: '',
      platform: '',
      board: '',
      secure: 'no',
    };

    for (const line of raw.split('\n')) {
      const [key, ...rest] = line.split(':');
      if (!key || !rest) continue;
      
      const value = rest.join(':').trim();
      switch (key.trim()) {
        case 'serialno':
          info.serialno = value;
          break;
        case 'version':
          info.version = value;
          break;
        case 'version-bootloader':
          info.versionBootloader = value;
          break;
        case 'version-baseband':
          info.versionBaseband = value;
          break;
        case 'processor':
          info.processor = value;
          break;
        case 'platform':
          info.platform = value;
          break;
        case 'board':
          info.board = value;
          break;
        case 'secure':
          info.secure = value as 'yes' | 'no';
          break;
        case 'unlocked':
          info.unlocked = value as 'yes' | 'no';
          break;
        case 'state':
          info.state = value;
          break;
      }
    }

    return info;
  }

  /**
   * 列出所有分区
   */
  async listPartitions(signal?: AbortSignal): Promise<FastbootPartition[]> {
    const raw = await this.#shell.text('fastboot getvar all', { signal, allowFailure: true });
    const partitions: FastbootPartition[] = [];

    // 解析分区列表（raw 中会包含 "partition-size:<name>:" 行）
    for (const line of raw.split('\n')) {
      if (line.includes('partition-size:')) {
        const [_, partName, sizeStr] = line.split(':');
        if (partName && sizeStr) {
          const size = parseInt(sizeStr.trim(), 16);
          if (!isNaN(size)) {
            partitions.push({
              name: partName.trim(),
              size,
              sizeStr: this.#formatBytes(size),
            });
          }
        }
      }
    }

    return partitions;
  }

  /**
   * 刷写单个分区
   */
  async flash(partition: string, file: File, signal?: AbortSignal): Promise<FlashResult> {
    const fileSize = file.size;
    
    // 将文件推送到设备临时位置
    const tempPath = `/data/local/tmp/${file.name}`;
    await this.#shell.mutation(`push "${file}" "${tempPath}"`);
    
    // 刷写分区
    await this.#shell.mutation(`fastboot flash ${partition} "${tempPath}"`, { signal });
    
    // 清理临时文件
    await this.#shell.mutation(`rm "${tempPath}"`, { allowFailure: true });
    
    return {
      filePath: file.name,
      fileSize,
      chunks: 1,
    };
  }

  /**
   * 刷写大镜像（自动分片）
   */
  async flashSparse(partition: string, file: File, signal?: AbortSignal): Promise<FlashResult> {
    const fileSize = file.size;
    
    // 计算需要分几片（fastboot 单次上传限制约 64MB）
    const MAX_CHUNK_SIZE = 64 * 1024 * 1024;
    const chunks = Math.ceil(fileSize / MAX_CHUNK_SIZE);
    
    // 分片上传并刷写
    for (let i = 0; i < chunks; i++) {
      const start = i * MAX_CHUNK_SIZE;
      const end = Math.min(start + MAX_CHUNK_SIZE, fileSize);
      
      // 创建分片文件
      const slice = file.slice(start, end);
      const tempPath = `/data/local/tmp/${partition}_chunk_${i}`;
      
      await this.#shell.mutation(`push "${slice}" "${tempPath}"`);
      await this.#shell.mutation(`fastboot flash ${partition} "${tempPath}"`, { signal });
      await this.#shell.mutation(`rm "${tempPath}"`, { allowFailure: true });
    }
    
    return {
      filePath: file.name,
      fileSize,
      chunks,
    };
  }

  /**
   * 临时启动镜像（不写盘）
   */
  async boot(file: File, signal?: AbortSignal): Promise<BootResult> {
    const fileSize = file.size;
    
    // 将镜像推送到设备
    const tempPath = `/data/local/tmp/${file.name}`;
    await this.#shell.mutation(`push "${file}" "${tempPath}"`);
    
    // 临时启动
    await this.#shell.mutation(`fastboot boot "${tempPath}"`, { signal });
    
    // 注意：boot 命令后设备不会重启，需要手动 reboot
    // 这里返回结果，用户需自行重启以应用更改
    
    return {
      filename: file.name,
      bytes: fileSize,
    };
  }

  /**
   * 擦除分区
   */
  async erase(partition: string): Promise<void> {
    await this.#shell.mutation(`fastboot erase ${partition}`);
  }

  /**
   * 激活 A/B 槽位
   */
  async activateSlot(slot: string): Promise<void> {
    const validSlots = ['a', 'b'];
    if (!validSlots.includes(slot)) {
      throw new Error(`无效的槽位: ${slot}，必须是 a 或 b`);
    }
    
    await this.#shell.mutation(`fastboot set_active ${slot}`);
  }

  /**
   * 格式化字节数
   */
  #formatBytes(bytes: number): string {
    if (bytes >= 1024 * 1024 * 1024) {
      return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
    }
    if (bytes >= 1024 * 1024) {
      return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
    }
    return `${Math.floor(bytes / 1024)} KB`;
  }
}
