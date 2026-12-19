import pytest

from tests.conftest import auth_headers, set_env


def chat(client, headers, message, **extra):
    response = client.post("/api/chat", json={"message": message, **extra}, headers=headers)
    assert response.status_code == 200, response.text
    return response.json()


def test_conversation_lifecycle(client, headers):
    first = chat(client, headers, "Tôi muốn mua tai nghe dưới 500k")
    conversation_id = first["conversation_id"]
    assert first["conversation_title"] == "Tôi muốn mua tai nghe dưới 500k"
    chat(client, headers, "Cái màu đen còn hàng không?", conversation_id=conversation_id)

    listing = client.get("/api/conversations", headers=headers).json()["conversations"]
    assert [c["id"] for c in listing] == [conversation_id]
    assert listing[0]["message_count"] == 4

    detail = client.get(f"/api/conversations/{conversation_id}", headers=headers).json()
    assert [m["role"] for m in detail["messages"]] == ["user", "assistant", "user", "assistant"]
    assert detail["messages"][2]["content"] == "Cái màu đen còn hàng không?"
    assert detail["last_message"] == detail["messages"][-1]["content"]

    renamed = client.patch(f"/api/conversations/{conversation_id}", json={"title": "  Tai nghe  "}, headers=headers)
    assert renamed.status_code == 200
    assert renamed.json()["title"] == "Tai nghe"

    assert client.delete(f"/api/conversations/{conversation_id}", headers=headers).status_code == 204
    assert client.get(f"/api/conversations/{conversation_id}", headers=headers).status_code == 404
    assert client.get("/api/conversations", headers=headers).json() == {"conversations": []}


def test_conversations_are_private_to_each_account(client):
    alice = auth_headers(client)
    bob = auth_headers(client)
    conversation_id = chat(client, alice, "Xin chào")["conversation_id"]

    assert client.get(f"/api/conversations/{conversation_id}", headers=bob).status_code == 404
    assert client.patch(f"/api/conversations/{conversation_id}", json={"title": "x"}, headers=bob).status_code == 404
    assert client.delete(f"/api/conversations/{conversation_id}", headers=bob).status_code == 404
    response = client.post("/api/chat", json={"message": "hi", "conversation_id": conversation_id}, headers=bob)
    assert response.status_code == 404
    assert client.get("/api/conversations", headers=bob).json() == {"conversations": []}
    assert client.get(f"/api/conversations/{conversation_id}", headers=alice).json()["message_count"] == 2


@pytest.mark.parametrize("conversation_id", ["khong-phai-uuid", "123", "00000000-0000-0000-0000-000000000000"])
def test_unknown_or_malformed_conversation_id_is_404_not_500(client, headers, conversation_id):
    assert client.get(f"/api/conversations/{conversation_id}", headers=headers).status_code == 404
    assert client.delete(f"/api/conversations/{conversation_id}", headers=headers).status_code == 404
    response = client.post("/api/chat", json={"message": "hi", "conversation_id": conversation_id}, headers=headers)
    assert response.status_code == 404


def test_switching_mode_updates_conversation(client, headers):
    conversation_id = chat(client, headers, "Xin chào")["conversation_id"]
    reply = chat(client, headers, "Giao hàng mấy ngày?", conversation_id=conversation_id, mode="without_context")
    assert reply["mode"] == "without_context"
    assert reply["used_context"] is False
    detail = client.get(f"/api/conversations/{conversation_id}", headers=headers).json()
    assert detail["mode"] == "without_context"


def test_long_titles_are_shortened(client, headers):
    reply = chat(client, headers, "tai nghe " * 20)
    assert len(reply["conversation_title"]) <= 52
    assert reply["conversation_title"].endswith("...")


def test_oldest_conversations_are_pruned_per_account(client, monkeypatch):
    set_env(monkeypatch, "MAX_CONVERSATIONS_PER_USER", 2)
    headers = auth_headers(client)
    ids = [chat(client, headers, f"Câu hỏi {i}")["conversation_id"] for i in range(3)]
    listed = [c["id"] for c in client.get("/api/conversations", headers=headers).json()["conversations"]]
    assert listed == [ids[2], ids[1]]
