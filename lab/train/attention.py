"""The authors' multi-head attention with a cheaper mask, same result.

model.py builds its mask as a float tensor of every head x batch x n x n, adds
the padding to it and compares with 0, in every layer. Here it is one boolean
batch x n x n tensor, broadcast over the heads. The arithmetic on the scores is
the authors' own.
"""
import torch


def forward(self, q, k=None, v=None, key_padding_mask=None, attn_mask=None):
    k = q if k is None else k
    v = q if v is None else v
    n_batch, n_key, n_dim = k.size()
    n_query, n_value = q.size(1), v.size(1)
    heads = self.n_heads

    Q = torch.matmul(q.contiguous().view(-1, n_dim), self.w_query).view(heads, n_batch, n_query, -1)
    K = torch.matmul(k.contiguous().view(-1, n_dim), self.w_key).view(heads, n_batch, n_key, -1)
    V = torch.matmul(v.contiguous().view(-1, n_dim), self.w_value).view(heads, n_batch, n_value, -1)
    U = self.norm_factor * torch.matmul(Q, K.transpose(2, 3))

    mask = None
    if attn_mask is not None:
        mask = attn_mask.view(n_batch, n_query, n_key) > 0
    if key_padding_mask is not None:
        padding = key_padding_mask.view(n_batch, 1, n_key) > 0
        mask = padding.expand(n_batch, n_query, n_key) if mask is None else mask | padding
    if mask is not None:
        U = U.masked_fill(mask.unsqueeze(0), -1e8)

    attention = torch.softmax(U, dim=-1)
    out = torch.matmul(attention, V).permute(1, 2, 0, 3).reshape(-1, heads * self.value_dim)
    out = torch.mm(out, self.w_out.view(-1, self.embedding_dim)).view(-1, n_query, self.embedding_dim)
    return out, attention
