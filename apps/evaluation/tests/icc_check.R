# 独立复算。只使用下面的虚构示例。行是作品，两列是身份对齐的两名初评人。
icc_a1 <- function(x) {
  n <- nrow(x)
  k <- ncol(x)
  d <- data.frame(score = as.vector(x), work = factor(rep(seq_len(n), k)),
                  examiner = factor(rep(seq_len(k), each = n)))
  ms <- anova(lm(score ~ work + examiner, data = d))[["Mean Sq"]]
  denom <- ms[1] + (k-1)*ms[3] + k*(ms[2]-ms[3])/n
  (ms[1]-ms[3]) / denom
}
fixtures <- list(
  cbind(c(1,2,3,5), c(2,2,4,4)),
  cbind(c(1.5,2.75,3.65,4.8,3.9), c(1.35,2.5,3.45,4.25,3.9)),
  cbind(c(1,2,3,4,5), c(5,4,3,2,1)),
  cbind(c(2,3,4), c(2,3,4))
)
print(vapply(fixtures, icc_a1, numeric(1)), digits = 16)
