import { EventEmitter } from "node:events";
import type { OrderDTO } from "../types/domain.js";

export interface OrderUpdateEvent {
  user_id: string;
  order: OrderDTO;
  timestamp: string;
}

class OrderEventBus extends EventEmitter {
  emitOrderUpdate(order: OrderDTO): void {
    const payload: OrderUpdateEvent = {
      user_id: order.user_id,
      order,
      timestamp: new Date().toISOString(),
    };
    this.emit(`user:${order.user_id}`, payload);
  }

  subscribeUser(
    userId: string,
    handler: (event: OrderUpdateEvent) => void
  ): () => void {
    const channel = `user:${userId}`;
    this.on(channel, handler);
    return () => {
      this.off(channel, handler);
    };
  }
}

export const orderEventBus = new OrderEventBus();
orderEventBus.setMaxListeners(200);
